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

it('auto-detects zh-CN system locale by default', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-studio-zh-'));
  const engine = await startEngineServer({
    store: new FileWorkspaceStore(dir),
    studioDir: resolve('apps/studio-ui/dist'),
  });
  const { browser } = await launchReplayBrowser();
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: 'zh-CN',
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    await page.goto(engine.studioUrl!);
    await page.getByTestId('choose-file').waitFor();
    expect(await page.getByTestId('choose-file').innerText()).toContain('选择文件');
    await ctx.close();
  } finally {
    await browser.close();
    await engine.close();
    await rm(dir, { recursive: true, force: true });
  }
});

it('loads the built Studio, auto-detects en-US locale, switches language in Settings, and persists the local session', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-studio-'));
  const engine = await startEngineServer({
    store: new FileWorkspaceStore(dir),
    studioDir: resolve('apps/studio-ui/dist'),
  });
  const { browser } = await launchReplayBrowser();
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: 'en-US',
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(engine.studioUrl!);
    await page.getByTestId('choose-file').waitFor();
    expect(await page.getByTestId('choose-file').innerText()).toContain('Choose file');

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
    await page.getByTestId('workspace-search').fill('no-match');
    await page.getByTestId('workspace-empty').waitFor();
    await page.getByTestId('workspace-search').fill('');
    await capture('dark');
    await page.getByTestId('race-badge').waitFor();
    expect(await page.getByTestId('race-badge').innerText()).toContain('Required Race');

    await page.getByTestId('tab-waterfall').click();
    await page.getByTestId('wf-race-edge').waitFor();
    expect(await page.getByTestId('wf-race-edge').textContent()).toBe('Required Race');
    await capture('waterfall-en');
    const find = page.getByTestId('wf-search');
    const count = page.getByTestId('wf-count');
    await find.fill('get 苹果 200');
    expect(await count.innerText()).toBe('1 / 2');
    await find.press('Shift+Enter');
    expect(await count.innerText()).toBe('2 / 2');
    expect(await page.getByTestId('wf-req-1').getAttribute('aria-current')).toBe('true');
    await page.getByRole('button', { name: 'Next request' }).click();
    expect(await count.innerText()).toBe('1 / 2');
    await page.getByRole('button', { name: 'Previous request' }).click();
    await find.press('Enter');
    expect(await count.innerText()).toBe('1 / 2');
    await find.fill('REQ_APPLE');
    expect(await count.innerText()).toBe('1 / 1');
    await find.press('Control+Enter');
    await page.getByTestId('event-drawer').waitFor();
    await page.getByText('act_1 → req_apple').waitFor();
    await page.keyboard.press('Escape');
    await page.getByTestId('event-drawer').waitFor({ state: 'detached' });
    expect(await find.evaluate((el) => document.activeElement === el)).toBe(true);
    await find.fill('404');
    expect(await count.innerText()).toBe('No matches');
    expect(await page.getByTestId('wf-race-edge').isVisible()).toBe(true);
    await find.press('Escape');
    expect(await find.inputValue()).toBe('');

    // Switch to Chinese via Settings modal and verify live update + persistence
    await page.getByTestId('open-settings').click();
    await page.getByTestId('settings-dialog').waitFor();
    await capture('settings-en');
    await page.getByTestId('lang-zh-CN').click();
    await capture('settings-zh');
    await page.getByTestId('settings-close').click();
    expect(await page.getByTestId('wf-race-edge').textContent()).toBe('必要竞态');
    await capture('waterfall-zh');
    await page.setViewportSize({ width: 375, height: 720 });
    await page.getByTestId('zoom-in').click();
    await find.fill('手机');
    await page.waitForFunction(() => (document.querySelector('.timeline')?.scrollLeft ?? 0) > 0);
    expect(await page.getByTestId('wf-open').innerText()).toContain('苹果手机');
    expect(await page.getByTestId('wf-req-0').isVisible()).toBe(true);
    expect(await page.getByTestId('wf-race-edge').isVisible()).toBe(true);
    expect(
      await page.locator('.waterfall').evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await page.locator('.waterfall').scrollIntoViewIfNeeded();
    await capture('waterfall-search-mobile');
    await page.getByTestId('wf-open').click();
    await page.getByTestId('event-drawer').waitFor();
    await page.getByTestId('drawer-close').click();
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.reload();
    await page.getByRole('heading', { name: bundle.manifest.title! }).waitFor();
    expect(await page.getByTestId('race-badge').innerText()).toContain('必要竞态');

    // Switch back to English via Settings modal
    await page.getByTestId('open-settings').click();
    await page.getByTestId('lang-en').click();
    await page.getByTestId('settings-close').click();
    expect(await page.getByTestId('race-badge').innerText()).toContain('Required Race');

    await page.getByTestId('tab-waterfall').click();
    await page.getByTestId('zoom-in').click();
    await page.getByText('2×').waitFor();
    await page.getByTestId('wf-req-0').click();
    await page.getByText('act_1 → req_apple').waitFor();
    await page.keyboard.press('Escape');
    await page.getByTestId('wf-action-0').click();
    await page.getByTestId('event-drawer').waitFor();
    await page.getByTestId('drawer-close').click();

    await page.getByTestId('action-replay').click();
    await page.getByTestId('run-start').waitFor();
    await page.getByTestId('action-codegen').click();
    await page.getByText('createDeferred', { exact: false }).first().waitFor();
    await page.getByTestId('tab-overview').click();
    await page.getByTestId('toggle-theme').click();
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
    await page.getByTestId('tab-waterfall').click();
    await page.getByTestId('wf-diag-0').click();
    await page.getByTestId('event-drawer').waitFor();
    await page.keyboard.press('Escape');
    await capture('form');
    expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true);
    expect(errors).toEqual([]);
    await ctx.close();
  } finally {
    await browser.close();
    await engine.close();
    await rm(dir, { recursive: true, force: true });
  }
});
