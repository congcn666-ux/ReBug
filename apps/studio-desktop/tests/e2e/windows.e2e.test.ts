import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, readFile, readdir, writeFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { chromium, type Page } from 'playwright';
import { expect, it } from 'vitest';
import { packRebugBundle } from '@rebug/protocol';
import { buildBB03Fixture } from '../../../../packages/engine/tests/e2e/bugbench-fixtures.js';
import { startBugBenchServer } from '../../../../examples/bugbench/server/index.js';

const run = promisify(execFile);
const ps = async (script: string) =>
  (
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
    })
  ).stdout.trim();
const exe = resolve('apps/studio-desktop/src-tauri/target/release/rebug-studio.exe');

// Compare the installed runtime with the test runner after startup failure.
// Only report categories, never the handshake, process environment or raw stderr.
async function probeEngine(dir: string) {
  const cwd = join(dirname(exe), 'engine');
  const installed = join(process.env.ProgramFiles ?? '', 'nodejs', 'node.exe');
  const runtimes = new Set([process.execPath, ...(existsSync(installed) ? [installed] : [])]);
  for (const runtime of runtimes) {
    const name = runtime === process.execPath ? 'PATH' : 'ProgramFiles';
    const child = spawn(runtime, ['main.mjs'], {
      cwd,
      windowsHide: true,
      env: {
        ...process.env,
        NODE_OPTIONS: undefined,
        NODE_PATH: undefined,
        REBUG_HOME: join(dir, 'probe-' + name),
        REBUG_DESKTOP: '1',
      },
    });
    let errors = '';
    child.stderr.on('data', (chunk) => (errors = (errors + chunk).slice(-4000)));
    child.stdin.on('error', () => {});
    const closed = once(child, 'close');
    const output = once(child.stdout, 'data').then(() => 'response');
    child.stdin.write('start\n');
    try {
      const result = await Promise.race([
        closed.then(([code]) => 'exit ' + code),
        output,
        sleep(5000, 'timeout'),
      ]);
      const category = errors.match(
        /\b(?:ERR_[A-Z_]+|EACCES|EPERM|ENOENT|SyntaxError|TypeError|ReferenceError)\b/,
      )?.[0];
      console.log('Packaged engine probe:', name, result, category ?? 'no known error');
    } finally {
      if (child.exitCode === null) child.kill();
      await closed;
    }
  }
}

const qaDesktop = process.env.REBUG_QA_DESKTOP ?? '';
const hosted =
  process.env.GITHUB_ACTIONS === 'true' &&
  process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  /^gha:.+$/.test(qaDesktop);
const expectedDesktop = /^ReBugQA-[a-f0-9]{32}$/.test(qaDesktop)
  ? qaDesktop
  : hosted
    ? qaDesktop.slice(4)
    : undefined;

// Elevated WebView2 hosts ignore WEBVIEW2_* overrides. Scope policy to the test
// executable on disposable GitHub VMs only. Never replace an existing value.
async function hostedPolicy(mode: 'set' | 'clear', env: NodeJS.ProcessEnv) {
  if (!hosted) return;
  const script = String.raw`
    $ErrorActionPreference = 'Stop'
    $root = [Microsoft.Win32.Registry]::LocalMachine
    $app = 'rebug-studio.exe'
    $values = @{
      AdditionalBrowserArguments = $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
      UserDataFolder = $env:WEBVIEW2_USER_DATA_FOLDER
    }
    foreach ($name in $values.Keys) {
      $key = $root.CreateSubKey("SOFTWARE\Policies\Microsoft\Edge\WebView2\$name")
      try {
        if ($env:REBUG_POLICY_MODE -eq 'set') {
          if ($null -ne $key.GetValue($app)) { throw "Unexpected existing $name policy" }
          $key.SetValue($app, $values[$name])
        } elseif ($key.GetValue($app) -eq $values[$name]) {
          $key.DeleteValue($app)
        }
      } finally { $key.Dispose() }
    }
  `;
  await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...env, REBUG_POLICY_MODE: mode },
    windowsHide: true,
  });
}

it.runIf(process.platform === 'win32' && Boolean(expectedDesktop))(
  'opens the Windows build, replays, minimizes, saves and stops its child processes',
  async () => {
    const desktop = await ps(`
      Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public class Desktop {
 [DllImport("user32.dll")] public static extern IntPtr GetThreadDesktop(uint id);
 [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern bool GetUserObjectInformation(IntPtr h,int index,StringBuilder b,int len,out int needed);
}
'@
      $b=New-Object Text.StringBuilder 256
      $needed=0
      if([Desktop]::GetUserObjectInformation([Desktop]::GetThreadDesktop([Desktop]::GetCurrentThreadId()),2,$b,512,[ref]$needed)){$b.ToString()}
    `);
    expect(desktop).toBe(expectedDesktop);
    expect(await ps('(Get-Process rebug-studio -ErrorAction SilentlyContinue).Count')).toBe('0');
    const report = resolve('scripts/benchmark/results/desktop.json');
    await mkdir(resolve('scripts/benchmark/results'), { recursive: true });
    await rm(report, { force: true });
    const readyMs: number[] = [];
    let firstLaunchMs: number | undefined;
    const temp = hosted ? (process.env.RUNNER_TEMP ?? tmpdir()) : tmpdir();
    const dir = await mkdtemp(join(temp, 'rebug-native-'));
    const bench = await startBugBenchServer({
      port: 0,
      staticDir: resolve('examples/bugbench/dist'),
    });
    const path = join(dir, 'form.rebug');
    await writeFile(path, await packRebugBundle(buildBB03Fixture(bench.url, 3)));
    let policyEnv: NodeJS.ProcessEnv | undefined;
    try {
      // Keep the hosted VM's first-ever Studio launch visible and exercise the
      // entire normal flow on it. Both timed launches use new processes and data.
      const phases = hosted ? ['first', 'normal', 'crash'] : ['normal', 'crash'];
      for (const phase of phases) {
        const crash = phase === 'crash';
        const listener = createServer().listen(0, '127.0.0.1');
        await once(listener, 'listening');
        const addr = listener.address();
        if (!addr || typeof addr === 'string') throw Error('No debug port');
        const port = addr.port;
        listener.close();
        const env = {
          ...process.env,
          REBUG_HOME: join(dir, phase),
          WEBVIEW2_USER_DATA_FOLDER: join(dir, 'view-' + phase),
          WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
            (hosted ? '--disable-gpu ' : '') +
            '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' +
            port,
        };
        policyEnv = env;
        await hostedPolicy('set', env);
        const started = performance.now();
        const app = spawn(exe, [path], { env, windowsHide: true });
        const exited = once(app, 'exit');
        let appOutput = '';
        const keep = (chunk: Buffer) => {
          appOutput = (appOutput + chunk.toString('utf8')).slice(-4000);
        };
        app.stdout?.on('data', keep);
        app.stderr?.on('data', keep);
        let page: Page | undefined;
        let ready = false;
        try {
          const url = 'http://127.0.0.1:' + port;
          await expect
            .poll(
              async () =>
                fetch(url + '/json/version', { signal: AbortSignal.timeout(120) })
                  .then((r) => r.ok)
                  .catch(() => false),
              { timeout: 20000, interval: 25 },
            )
            .toBe(true);
          const cdpMs = performance.now() - started;
          const browser = await chromium.connectOverCDP(url);
          const ctx = browser.contexts()[0]!;
          page = ctx.pages()[0] ?? (await ctx.waitForEvent('page'));
          const pageMs = performance.now() - started;
          console.log('WebView2 attached (ms)', Math.round(cdpMs), Math.round(pageMs));
          page.setDefaultTimeout(16000);
          await page.locator('.studio').waitFor();
          const elapsed = performance.now() - started;
          ready = true;
          if (phase === 'first') firstLaunchMs = elapsed;
          else readyMs.push(elapsed);
          console.log(
            'Studio ready including CDP (ms)',
            phase,
            Math.round(elapsed),
            JSON.stringify({ cdpMs: Math.round(cdpMs), pageMs: Math.round(pageMs) }),
          );
          await page.getByRole('heading', { name: 'BB-03 Deep Form TypeError' }).waitFor();
          expect((await readdir(env.WEBVIEW2_USER_DATA_FOLDER)).length).toBeGreaterThan(0);
          const child = Number(
            await ps(
              '(Get-CimInstance Win32_Process -Filter "ParentProcessId=' +
                app.pid +
                " AND Name='node.exe'\").ProcessId",
            ),
          );
          expect(child).toBeGreaterThan(0);
          await page.getByTestId(crash ? 'action-minimize' : 'action-replay').click();
          await page.getByTestId('run-start').click();
          const pids = [child];
          if (crash) {
            await page.locator('.curve svg circle').first().waitFor();
            const browsers = await ps(
              '(Get-CimInstance Win32_Process -Filter "ParentProcessId=' + child + '").ProcessId',
            );
            pids.push(...browsers.split(/\s+/).map(Number).filter(Boolean));
            expect(pids.length).toBeGreaterThan(1);
            app.kill();
          } else {
            await page.locator('[data-result=REPRODUCED]').waitFor();
            await page.getByTestId('action-minimize').click();
            await page.getByTestId('run-start').click();
            await page.getByTestId('promote-minimized').waitFor({ timeout: 45000 });
            expect(await page.locator('li[data-cut=true]').count()).toBe(9);
            await page.getByTestId('promote-minimized').click();
            await page.getByText('BB-03 Deep Form TypeError · Minimized').waitFor();
            await page.getByTestId('action-codegen').click();
            const preview = page.locator('.codePanel pre');
            await preview.locator('.keyword').first().waitFor();
            const output = join(dir, phase + '-export.spec.ts');
            await page.getByTestId('code-save').click();
            const dialog = await run(
              'powershell.exe',
              [
                '-NoProfile',
                '-NonInteractive',
                '-File',
                resolve('apps/studio-desktop/scripts/native-dialog.ps1'),
                String(app.pid),
                output,
              ],
              { windowsHide: true, timeout: 15000 },
            );
            console.log(dialog.stdout.trim());
            await page.locator('[data-testid="code-status"][data-status="saved"]').waitFor();
            console.log(
              'Saved test files:',
              (await readdir(dir)).filter((f) => f.startsWith(phase + '-export.')),
            );
            expect(await readFile(output, 'utf8')).toBe(await preview.textContent());
            await run(exe, [resolve('examples/bugbench/fixtures/bb01.rebug')], {
              env,
              windowsHide: true,
              timeout: 10000,
            });
            await page.getByRole('heading', { name: /BB-01/ }).waitFor();
            expect(
              await ps(`
              Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class StudioWindow {
 delegate bool Callback(IntPtr h, IntPtr arg);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback fn, IntPtr arg);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,System.Text.StringBuilder text,int size);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,int msg,IntPtr w,IntPtr l);
 public static bool Close(int owner){
    bool sent=false;
    EnumWindows((h,arg)=>{
       int pid;
       GetWindowThreadProcessId(h,out pid);
       if(pid!=owner || !IsWindowVisible(h))return true;
       var text=new System.Text.StringBuilder(256);
       GetWindowText(h,text,256);
       if(text.ToString().Contains("ReBug Studio")) sent=PostMessage(h,16,IntPtr.Zero,IntPtr.Zero);
       return !sent;
    },IntPtr.Zero);
    return sent;
 }
}
'@
              [StudioWindow]::Close(${app.pid})
            `),
            ).toBe('True');
          }
          await Promise.race([
            exited,
            sleep(8000).then(() => {
              throw Error('Host failed to exit');
            }),
          ]);
          expect(
            await ps(
              '@(Get-Process -Id ' +
                pids.join(',') +
                ' -ErrorAction SilentlyContinue).Count; exit 0',
            ),
          ).toBe('0');
          console.log(
            crash
              ? 'Crash cleanup verified'
              : 'Cold and warm open, replay, reduction, native save and exit verified',
          );
        } catch (error) {
          console.log(
            'Studio host state:',
            JSON.stringify({
              exitCode: app.exitCode,
              signal: app.signalCode,
              elapsedMs: Math.round(performance.now() - started),
            }),
          );
          if (appOutput) console.log('Studio host output (tail):\n' + appOutput.slice(-2000));
          console.log(
            'WebView2 runtime:',
            await ps(
              "$k='HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}','HKLM:\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}','HKCU:\\SOFTWARE\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'; $v=@($k | ForEach-Object { (Get-ItemProperty -Path $_ -Name pv -ErrorAction SilentlyContinue).pv } | Where-Object { $_ }); if($v.Count){$v -join ','}else{'not found'}",
            ).catch((e: unknown) => 'query failed: ' + String(e)),
          );
          if (page && !page.isClosed())
            console.log(
              (await page.locator('body').innerText())
                .slice(0, 400)
                .replace(/[a-f0-9]{64}/gi, '[redacted]'),
            );
          if (!ready) {
            await probeEngine(dir).catch(() => console.log('Packaged engine probe failed'));
          }
          throw error;
        } finally {
          if (app.exitCode === null && app.signalCode === null) app.kill();
          await exited;
          await hostedPolicy('clear', env);
          policyEnv = undefined;
        }
      }
      const limitMs = 1500;
      const passed =
        (!hosted || (firstLaunchMs ?? 0) > 0) &&
        readyMs.length === 2 &&
        readyMs.every((ms) => ms > 0 && ms < limitMs);
      await writeFile(
        report,
        JSON.stringify({ firstLaunchMs, readyMs, limitMs, passed }, null, 2) + '\n',
      );
      expect(passed, 'Both fresh Studio profiles must be ready in under 1.5 s').toBe(true);
    } finally {
      if (policyEnv) await hostedPolicy('clear', policyEnv);
      await bench.close();
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
  },
  120000,
);
