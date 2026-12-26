import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { expect, it } from 'vitest';
import { startEngineServer, FileWorkspaceStore } from '@rebug/server';
import { launchReplayBrowser, Replayer } from '@rebug/engine';
import { packRebugBundle } from '@rebug/protocol';
import { buildBB01Fixture } from '../../../../packages/engine/tests/e2e/bugbench-fixtures.js';
import { startBugBenchServer } from '../../../../examples/bugbench/server/index.js';

it('compares the buggy and fixed BB-01 runs through Studio controls and screenshots', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-runner-'));
  const store = new FileWorkspaceStore(dir);
  const target = await startBugBenchServer({
    port: 0,
    staticDir: resolve('examples/bugbench/dist'),
    delayScale: 0.2,
  });
  const engine = await startEngineServer({ store, studioDir: resolve('apps/studio-ui/dist') });
  const { browser } = await launchReplayBrowser();
  try {
    const bundle = buildBB01Fixture(target.url);
    const original = await new Replayer().replayBundle(bundle, {
      browser,
      captureScreenshot: true,
    });
    expect(original.status).toBe('REPRODUCED');
    bundle.screenshots['failure.png'] = original.screenshotBytes!;
    const archive = await packRebugBundle(bundle);
    await store.importBundle(archive, 'Other recording');
    await store.importBundle(archive, 'Active recording');
    const page = await browser.newPage({ viewport: { width: 1360, height: 1050 } });
    page.setDefaultTimeout(13000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      // Interrupt exactly once after a real event. Record only the cursor, never the launch token.
      const cursors: string[] = [];
      Object.assign(window, { cursors });
      window.WebSocket = class extends WebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          super(url, protocols);
          cursors.push(new URL(url).searchParams.get('after') ?? '');
          if (cursors.length === 1) {
            this.addEventListener('message', () => this.close(), { once: true });
          }
        }
      };
    });
    await page.goto(engine.studioUrl!);
    await page.getByTestId('action-replay').click();
    await page.getByTestId('run-target').fill(target.url + '?mode=buggy');
    await page.getByTestId('run-speed').selectOption('2');
    await page.getByTestId('run-mode').selectOption('live');
    await page.getByTestId('tab-overview').click();
    expect(await page.getByTestId('run-target').isVisible()).toBe(false);
    await page.getByTestId('tab-run').click();
    expect(await page.getByTestId('run-mode').inputValue()).toBe('live');
    expect(await page.getByTestId('run-speed').inputValue()).toBe('2');
    await page.getByTestId('run-start').click();
    await page.locator('[data-result=REPRODUCED]').waitFor();
    const cursors = await page.evaluate(() => (window as Window & { cursors?: string[] }).cursors);
    expect(cursors).toHaveLength(2);
    expect(cursors?.[0]).toBe('0');
    expect(Number(cursors?.[1])).toBeGreaterThan(0);
    expect(await page.locator('[role=log] .replay-started').count()).toBe(1);
    expect(await page.locator('[role=log] .action-done').count()).toBe(2);
    expect(await page.getByTestId('partial-log').count()).toBe(0);
    expect(
      await page.locator('[role=log] [data-barrier="request-fulfilled"]').count(),
    ).toBeGreaterThan(0);
    await page.getByTestId('run-target').fill(target.url + '?mode=fixed');
    await page.getByTestId('run-start').click();
    await page.locator('[data-result=NOT_REPRODUCED]').waitFor();
    await page.getByTestId('action-verify').click();
    await page.getByTestId('run-count').fill('2');
    await page.getByTestId('run-mode').selectOption('mock');
    await page.getByTestId('run-target').fill(target.url + '?mode=buggy');
    await page.getByTestId('run-start').click();
    await page.locator('.sectionTitle [data-result=STILL_FAILING]').waitFor();
    await page.getByTestId('run-target').fill(target.url + '?mode=fixed');
    await page.getByTestId('run-start').click();
    await page.locator('.sectionTitle [data-result=FIXED]').waitFor();
    expect(await page.getByTestId('verify-passed-summary').innerText()).toContain('2 / 2');
    await page.waitForFunction(
      () =>
        document.images.length === 2 &&
        Array.from(document.images).every((img) => img.naturalWidth > 0),
    );
    const shots = await page
      .locator('figure img')
      .evaluateAll((images) => images.map((image) => image.getAttribute('src')));
    expect(shots[0] !== shots[1]).toBe(true);
    if (process.env.STUDIO_SHOTS)
      await page.screenshot({
        path: join(process.env.STUDIO_SHOTS, 'verified.png'),
        fullPage: true,
      });
    await page.getByTestId('run-count').fill('8');
    await page.getByTestId('run-start').click();
    await page.getByTestId('running-badge').waitFor();
    await page.getByRole('button', { name: /Other recording/ }).click();
    await page.getByTestId('action-replay').click();
    expect(await page.getByTestId('run-target').inputValue()).toBe('');
    expect(await page.getByTestId('run-start').isEnabled()).toBe(true);
    await page.getByRole('button', { name: /Active recording/ }).click();
    await page.getByTestId('run-cancel').waitFor();
    expect(await page.getByTestId('run-count').inputValue()).toBe('8');
    expect(await page.getByTestId('run-target').inputValue()).toBe(target.url + '?mode=fixed');
    await page.getByTestId('run-cancel').click();
    await page.locator('[data-result=cancelled]').waitFor();
    expect(await page.getByTestId('running-badge').count()).toBe(0);
    await page.getByRole('button', { name: /Other recording/ }).click();
    await page.getByTestId('tab-overview').waitFor();
    await page.getByRole('button', { name: /Active recording/ }).click();
    await page.locator('[data-result=cancelled]').waitFor();
    // An unreachable engine must not unlock Start. A manual retry should
    // resume this run even when it finished during the interruption.
    await page.route('**/api/runs/*/summary', (route) => route.abort(), { times: 1 });
    await page.evaluate(() => {
      let failures = 4;
      window.WebSocket = class extends WebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          if (failures-- > 0) throw new Error('Connection unavailable');
          super(url, protocols);
        }
      };
    });
    await page.getByTestId('action-replay').click();
    await page.getByTestId('run-start').click();
    await page.getByTestId('retry-stream').waitFor();
    expect(await page.getByTestId('run-start').count()).toBe(0);
    expect(await page.getByTestId('run-cancel').isEnabled()).toBe(true);
    await page.getByTestId('retry-stream').click();
    await page.locator('[data-result=NOT_REPRODUCED]').waitFor();
    expect(await page.getByTestId('partial-log').count()).toBe(0);
    expect(await page.locator('[role=log] .finished').count()).toBe(1);
    // Lose the final message and all reconnect attempts. The durable summary
    // should settle the run, with a warning that the log is incomplete.
    await page.evaluate(() => {
      let interrupted = false;
      window.WebSocket = class extends WebSocket {
        constructor(url: string | URL, protocols?: string | string[]) {
          if (interrupted) throw new Error('Test connection unavailable');
          super(url, protocols);
          this.addEventListener('message', (message) => {
            if (JSON.parse(message.data).event.type !== 'finished') return;
            interrupted = true;
            message.stopImmediatePropagation();
            this.close();
          });
        }
      };
    });
    await page.getByTestId('action-replay').click();
    await page.getByTestId('run-start').click();
    await page.getByTestId('partial-log').waitFor();
    await page.locator('[data-result=NOT_REPRODUCED]').waitFor();
    expect(await page.locator('[role=log] .finished').count()).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await engine.close();
    await target.close();
    await rm(dir, { recursive: true, force: true });
  }
});
