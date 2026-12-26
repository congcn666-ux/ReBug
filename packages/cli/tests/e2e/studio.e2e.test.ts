import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { expect, it } from 'vitest';
import { launchReplayBrowser } from '@rebug/engine';

it('boots the shipped Studio from the CLI with the explicit BB-01 input selected', async () => {
  const root = await mkdtemp(join(tmpdir(), 'rebug-cli-web-'));
  const { browser } = await launchReplayBrowser();
  const processHandle = spawn(
    process.execPath,
    [
      resolve('packages/cli/dist/cli.mjs'),
      'studio',
      './examples/bugbench/fixtures/bb01.rebug',
      '--web',
      '--no-open',
    ],
    {
      env: { ...process.env, REBUG_HOME: root },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const lines = createInterface({ input: processHandle.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(12000) }),
      once(processHandle, 'exit').then(() => {
        throw new Error('Studio exited before startup');
      }),
    ]);
    const url = new URL(String(line).replace(/^ReBug Studio /, ''));
    expect(url.hostname).toBe('127.0.0.1');
    const page = await browser.newPage();
    await page.goto(url.href);
    await page
      .getByRole('heading', { name: 'BB-01 Search Autocomplete Race' })
      .waitFor({ timeout: 8000 });
    expect(new URL(page.url()).hash).toBe('');
    expect(await page.locator('.entry[aria-pressed=true]').count()).toBe(1);
  } finally {
    lines.close();
    if (processHandle.exitCode === null && processHandle.signalCode === null) {
      const exited = once(processHandle, 'exit');
      processHandle.kill();
      await exited;
    }
    await browser.close();
    await rm(root, { recursive: true, force: true });
  }
});
