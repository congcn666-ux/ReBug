import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { expect, it } from 'vitest';
import { startEngineServer, FileWorkspaceStore } from '@rebug/server';
import { launchReplayBrowser } from '@rebug/engine';
import { packRebugBundle } from '@rebug/protocol';
import {
  buildBB01Fixture,
  buildBB03Fixture,
} from '../../../../packages/engine/tests/e2e/bugbench-fixtures.js';

it('loads the built Studio, imports via drag and drop and persists the local session', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-studio-'));
  const engine = await startEngineServer({
    store: new FileWorkspaceStore(dir),
    studioDir: resolve('apps/studio-ui/dist'),
  });
  const { browser } = await launchReplayBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(engine.studioUrl!);
    await page.getByText('选择文件').waitFor();
    const capture = async (name: string) => {
      if (process.env.STUDIO_SHOTS)
        await page.screenshot({ path: join(process.env.STUDIO_SHOTS, name + '.png') });
    };
    await capture('empty');
    const bundle = buildBB01Fixture('https://example.test');
    bundle.causalGraph.responseOrderEdges[0]!.required = true;
    const bytes = await packRebugBundle(bundle);
    const dataTransfer = await page.evaluateHandle((data) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(data)], 'test.rebug'));
      return dt;
    }, Array.from(bytes));
    await page.locator('main').dispatchEvent('drop', { dataTransfer });
    await page.getByRole('heading', { name: bundle.manifest.title! }).waitFor();
    await page.getByPlaceholder('搜索名称或站点').fill('no-match');
    await page.getByText('未找到匹配的复现包').waitFor();
    await page.getByPlaceholder('搜索名称或站点').fill('');
    await capture('dark');
    await page.getByText('必要竞态').waitFor();
    await page.getByRole('tab', { name: '竞态瀑布图' }).click();
    await page.getByText('必要竞态', { exact: true }).waitFor();
    await capture('waterfall');
    await page.getByLabel('放大时间轴').click();
    await page.getByText('2×').waitFor();
    await page.getByRole('button', { name: 'GET /api/search?q=苹果', exact: true }).click();
    await page.getByText('act_1 → req_apple').waitFor();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: '操作 1 input' }).click();
    await page.getByText('定位策略').waitFor();
    await page.getByLabel('关闭检查').click();
    await page.getByRole('button', { name: '重放', exact: true }).click();
    await page.getByRole('button', { name: '开始重放' }).waitFor();
    await page.getByRole('button', { name: '生成代码' }).click();
    await page.getByText('createDeferred', { exact: false }).first().waitFor();
    await page.getByRole('tab', { name: '概览' }).click();
    await page.getByLabel('切换主题').click();
    await page.reload();
    await page.getByRole('heading', { name: bundle.manifest.title! }).waitFor();
    expect(await page.locator('.studio.light').count()).toBe(1);
    await capture('light');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await page.getByRole('heading', { name: bundle.manifest.title! }).waitFor();
    await capture('mobile');
    const form = buildBB03Fixture('https://example.test', 10);
    form.diagnostics.push({
      kind: 'js-error',
      id: 'fixture',
      message: 'TypeError: discount',
      seq: 36,
      wallTime: 1700000002000,
      perfTime: 2000,
    });
    form.manifest.diagnosticCount = 1;
    await page.locator('input[type=file]').setInputFiles({
      name: 'form.rebug',
      mimeType: 'application/zip',
      buffer: Buffer.from(await packRebugBundle(form)),
    });
    await page.getByRole('heading', { name: form.manifest.title! }).waitFor();
    await page.getByRole('tab', { name: '竞态瀑布图' }).click();
    await page.getByRole('button', { name: '诊断 TypeError: discount' }).click();
    await page.getByText('异常详情').waitFor();
    await page.keyboard.press('Escape');
    await capture('form');
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await engine.close();
    await rm(dir, { recursive: true, force: true });
  }
});
