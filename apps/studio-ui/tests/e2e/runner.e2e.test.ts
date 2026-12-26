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
    await store.importBundle(await packRebugBundle(bundle));
    const page = await browser.newPage({ viewport: { width: 1360, height: 1050 } });
    page.setDefaultTimeout(13000);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(engine.studioUrl!);
    const press = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await press('重放');
    await page.getByLabel('目标地址').fill(target.url + '?mode=buggy');
    await page.getByLabel('重放速度').selectOption('2');
    await page.getByLabel('网络模式').selectOption('live');
    await press('开始重放');
    await page.locator('[data-result=REPRODUCED]').waitFor();
    expect(await page.getByRole('log').innerText()).toContain('放行响应');
    await page.getByLabel('目标地址').fill(target.url + '?mode=fixed');
    await press('开始重放');
    await page.locator('[data-result=NOT_REPRODUCED]').waitFor();
    await press('修复验证');
    await page.getByLabel('验证轮次').fill('2');
    await page.getByLabel('网络模式').selectOption('mock');
    await page.getByLabel('目标地址').fill(target.url + '?mode=buggy');
    await press('开始修复验证');
    await page.locator('.sectionTitle [data-result=STILL_FAILING]').waitFor();
    await page.getByLabel('目标地址').fill(target.url + '?mode=fixed');
    await press('开始修复验证');
    await page.locator('.sectionTitle [data-result=FIXED]').waitFor();
    await page.getByText('通过 2 / 2').waitFor();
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
    await press('开始修复验证');
    await press('取消');
    await page.locator('[data-result=cancelled]').waitFor();
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await engine.close();
    await target.close();
    await rm(dir, { recursive: true, force: true });
  }
});
