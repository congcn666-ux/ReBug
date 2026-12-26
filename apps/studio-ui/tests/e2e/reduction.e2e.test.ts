import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { expect, it } from 'vitest';
import { startEngineServer, FileWorkspaceStore } from '@rebug/server';
import { launchReplayBrowser } from '@rebug/engine';
import { packRebugBundle } from '@rebug/protocol';
import { buildBB03Fixture } from '../../../../packages/engine/tests/e2e/bugbench-fixtures.js';
import { startBugBenchServer } from '../../../../examples/bugbench/server/index.js';

it('shows BB-03 convergence and opens the reduced recording', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-reduce-'));
  const store = new FileWorkspaceStore(dir);
  const target = await startBugBenchServer({
    port: 0,
    staticDir: resolve('examples/bugbench/dist'),
  });
  const engine = await startEngineServer({ store, studioDir: resolve('apps/studio-ui/dist') });
  const { browser } = await launchReplayBrowser();
  try {
    const bundle = buildBB03Fixture(target.url, 10);
    await store.importBundle(await packRebugBundle(bundle));
    const page = await browser.newPage({ viewport: { width: 1360, height: 960 } });
    page.setDefaultTimeout(25000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(engine.studioUrl!);
    await page.getByTestId('action-minimize').click();
    await page.getByTestId('run-start').click();
    await page.locator('.curve svg circle').nth(1).waitFor();
    await page.getByTestId('promote-minimized').waitFor();
    expect(await page.locator('li[data-cut=true]').count()).toBe(30);
    if (process.env.STUDIO_SHOTS)
      await page.screenshot({ path: join(process.env.STUDIO_SHOTS, 'reduced.png') });
    await page.getByTestId('promote-minimized').click();
    await page.getByText('BB-03 Deep Form TypeError · Minimized').waitFor();
    await page.locator('.metrics b').getByText('5', { exact: true }).waitFor();
    expect((await store.listBundles()).length).toBe(2);
    await page.getByTestId('action-codegen').click();
    const preview = page.locator('.codePanel pre');
    await preview.locator('.keyword').first().waitFor();
    await page.getByTestId('code-mode').selectOption('live');
    await page.locator('.codePanel .comment').filter({ hasText: 'live mode' }).waitFor();
    expect(await preview.textContent()).toContain('85.7% reduction');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text: string) => {
            document.body.dataset.copied = text;
          },
        },
      });
    });
    await page.getByTestId('code-copy').click();
    await page.locator('[data-testid="code-status"][data-status="copied"]').waitFor();
    expect(await page.locator('body').getAttribute('data-copied')).toBe(
      await preview.textContent(),
    );
    const download = page.waitForEvent('download');
    await page.getByTestId('code-save').click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.spec\.ts$/);
    expect(await readFile(await file.path(), 'utf8')).toBe(await preview.textContent());
    await page.getByTestId('tab-privacy').click();
    await page.locator('[data-testid="audit-status"][data-state="fixed"]').waitFor();
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
    await engine.close();
    await target.close();
    await rm(dir, { recursive: true, force: true });
  }
});
