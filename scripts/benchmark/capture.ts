import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import type { Browser } from '@playwright/test';
import type * as SDK from '@rebug/sdk';

const run = promisify(execFile);
declare global {
  interface Window {
    ReBug: typeof SDK;
  }
}

async function workingSet(pids: number[]) {
  if (!pids.length || !pids.every(Number.isSafeInteger)) throw Error('Missing renderer processes');
  const windows = process.platform === 'win32';
  const { stdout } = windows
    ? await run(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '(Get-Process -Id ' + pids.join(',') + ' -ErrorAction SilentlyContinue).WorkingSet64',
        ],
        { windowsHide: true },
      )
    : await run('ps', ['-o', 'rss=', '-p', pids.join(',')]);
  const total = stdout
    .trim()
    .split(/\s+/)
    .map(Number)
    .reduce((a, b) => a + b, 0);
  if (!(total > 0)) throw Error('No renderer memory sample');
  return total * (windows ? 1 : 1024);
}

export async function measureCapture(browser: Browser, url: string) {
  const cdp = await browser.newBrowserCDPSession();
  async function sample(enabled: boolean) {
    const page = await browser.newPage();
    try {
      await page.goto(url + '/bb03');
      await page.getByTestId('bb03-tab-filter').waitFor();
      const monitor = await page.context().newCDPSession(page);
      await monitor.send('Performance.enable');
      const measure = async () => {
        const { metrics } = await monitor.send('Performance.getMetrics');
        const read = (name: string) => {
          const value = metrics.find((metric) => metric.name === name)?.value;
          if (value === undefined) throw Error('Missing CDP metric: ' + name);
          return value;
        };
        return { cpu: read('ThreadTime'), time: read('Timestamp'), heap: read('JSHeapUsedSize') };
      };
      if (enabled) {
        await page.addScriptTag({
          path: fileURLToPath(new URL('../../packages/sdk/dist/index.iife.js', import.meta.url)),
        });
        await page.evaluate('window.ReBug.initReBug({showWidget:false}); void 0');
      }
      const rss = async () =>
        workingSet(
          (await cdp.send('SystemInfo.getProcessInfo')).processInfo
            .filter((proc) => proc.type === 'renderer')
            .map((proc) => proc.id),
        );
      const startRss = await rss();
      // Chromium on Windows initially reports zero, then switches to a cumulative
      // thread clock. Do not count the first non-zero value as part of the test.
      let start = await measure();
      const deadline = performance.now() + 5000;
      for (;;) {
        await page.waitForTimeout(50);
        const next = await measure();
        if (start.cpu > 0 && next.cpu > start.cpu) {
          start = next;
          break;
        }
        if (performance.now() > deadline) throw Error('Renderer thread clock is unavailable');
        start = next;
      }
      let heap = start.heap;
      for (let i = 0; i < 8; i++) {
        await page.evaluate(async () => {
          for (let n = 0; n < 5; n++) {
            document.querySelector<HTMLButtonElement>('[data-testid="bb03-tab-filter"]')!.click();
            await new Promise((resolve) => setTimeout(resolve, 80));
          }
        });
        heap = Math.max(heap, (await measure()).heap);
      }
      const end = await measure();
      if (end.time <= start.time || end.cpu <= start.cpu)
        throw Error('Invalid renderer clock sample');
      const captured = enabled
        ? await page.evaluate(
            () => window.ReBug.getActiveSession()!.buffer.getSnapshotData().actions.length,
          )
        : 0;
      if (enabled && captured < 40) throw Error('Capture sample missed actions: ' + captured);
      return {
        captured,
        cpuPercent: (100 * (end.cpu - start.cpu)) / (end.time - start.time),
        heap,
        rendererBytes: Math.max(startRss, await rss()),
      };
    } finally {
      await page.close();
    }
  }
  try {
    const pairs = [];
    for (let i = 0; i < 3; i++) {
      const first = await sample(i === 1);
      const second = await sample(i !== 1);
      pairs.push(
        i === 1 ? { baseline: second, active: first } : { baseline: first, active: second },
      );
    }
    const cpuDelta = pairs
      .map((p) => p.active.cpuPercent - p.baseline.cpuPercent)
      .sort((a, b) => a - b)[1]!;
    const maxHeapDelta = Math.max(...pairs.map((p) => p.active.heap - p.baseline.heap));
    const maxRssDelta = Math.max(
      ...pairs.map((p) => p.active.rendererBytes - p.baseline.rendererBytes),
    );
    return { pairs, cpuDelta, maxHeapDelta, maxRssDelta };
  } finally {
    await cdp.detach();
  }
}
