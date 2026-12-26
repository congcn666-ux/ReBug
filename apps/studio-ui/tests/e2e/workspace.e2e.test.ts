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

async function openWorkspace(locale = 'en-US') {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-workspace-'));
  const store = new FileWorkspaceStore(dir);
  const engine = await startEngineServer({ store, studioDir: resolve('apps/studio-ui/dist') });
  const { browser } = await launchReplayBrowser();
  const page = await browser.newPage({ locale });
  page.setDefaultTimeout(5000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  return {
    store,
    page,
    url: engine.studioUrl!,
    async close() {
      await browser.close();
      await engine.close();
      await rm(dir, { recursive: true, force: true });
      expect(errors).toEqual([]);
    },
  };
}

it('combines site and verification filters, clears them and selects a match by keyboard', async () => {
  const { page, store, url, close } = await openWorkspace();
  try {
    const a = await store.importBundle(await packRebugBundle(buildBB01Fixture('https://a.test')));
    const b = await store.importBundle(
      await packRebugBundle(buildBB03Fixture('https://b.test', 10)),
    );
    const { run } = await store.startRun(a.id, 'verify');
    await store.finishRun(run.id, { status: 'completed', verdict: 'FIXED' });
    await page.goto(url);
    await page.getByRole('heading', { name: b.name }).waitFor();
    await page.getByTestId('toggle-workspace').click();
    await page.keyboard.press('Control+k');
    const search = page.getByTestId('workspace-search');
    await search.waitFor();
    expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
    const filter = page.getByTestId('workspace-filter');
    await filter.selectOption('fixed');
    expect(await page.locator('.entry').count()).toBe(1);
    await search.fill('B.TEST');
    await page.getByTestId('workspace-empty').waitFor();
    expect(await page.getByRole('heading', { name: b.name }).isVisible()).toBe(true);
    await page.getByTestId('clear-filters').click();
    expect(await filter.inputValue()).toBe('all');
    expect(await search.inputValue()).toBe('');
    expect(await page.locator('.entry').count()).toBe(2);
    await page.keyboard.type('a.test');
    await page.keyboard.press('Enter');
    await page.getByRole('heading', { name: a.name }).waitFor();
    await page.setViewportSize({ width: 360, height: 640 });
    const toggle = page.getByTestId('toggle-workspace');
    await search.waitFor({ state: 'detached' });
    await toggle.click();
    const dialog = page.getByRole('dialog', { name: 'Workspace' });
    await dialog.waitFor();
    await page.keyboard.press('Control+k');
    await page.keyboard.press('Escape');
    expect(await search.inputValue()).toBe('');
    if (process.env.STUDIO_SHOTS)
      await page.screenshot({ path: join(process.env.STUDIO_SHOTS, 'sidebar.png') });
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    expect(await toggle.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.keyboard.press('Control+k');
    await search.fill('b.test');
    expect(await page.locator('.entry b').allTextContents()).toEqual([b.name]);
    expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.keyboard.press('Enter');
    await dialog.waitFor({ state: 'detached' });
    await page.getByRole('heading', { name: b.name }).waitFor();
    await page.getByTestId('open-settings').click();
    await page.keyboard.press('Control+k');
    expect(await dialog.count()).toBe(0);
  } finally {
    await close();
  }
});

it('supports arrow-key settings and follows system appearance across reloads', async () => {
  const { page, url, close } = await openWorkspace();
  try {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(url);
    const open = page.getByTestId('open-settings');
    const dialog = page.getByRole('dialog');
    await open.click();
    await dialog.waitFor();
    await page.keyboard.press('Tab');
    expect(
      await page.getByTestId('lang-system').evaluate((el) => el === document.activeElement),
    ).toBe(true);
    await page.keyboard.press('ArrowLeft');
    await page.getByRole('dialog', { name: '设置' }).waitFor();
    expect(await page.getByTestId('lang-zh-CN').isChecked()).toBe(true);
    await page.keyboard.press('Tab');
    expect(await page.getByTestId('theme-dark').isChecked()).toBe(true);
    await page.keyboard.press('ArrowLeft');
    await page.locator('.studio.light').waitFor();
    expect(await page.getByTestId('theme-system').isChecked()).toBe(true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    expect(await open.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.reload();
    await page.locator('.studio.light').waitFor();
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.locator('.studio:not(.light)').waitFor();
    await page.getByTestId('toggle-theme').click();
    await page.locator('.studio.light').waitFor();
    await open.click();
    expect(await page.getByTestId('theme-light').isChecked()).toBe(true);
  } finally {
    await close();
  }
});

it('keeps settings usable without persistent storage on a short narrow screen', async () => {
  const { page, url, close } = await openWorkspace();
  try {
    await page.setViewportSize({ width: 320, height: 420 });
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Unavailable', 'SecurityError');
        },
      });
    });
    await page.goto(url);
    await page.getByTestId('open-settings').click();
    await page.getByTestId('lang-zh-CN').click();
    await page.getByTestId('theme-light').click();
    await page.locator('.studio.light').waitFor();
    const dialog = page.getByRole('dialog', { name: '设置' });
    expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    expect(await dialog.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
    if (process.env.STUDIO_SHOTS)
      await page.screenshot({ path: join(process.env.STUDIO_SHOTS, 'settings-small.png') });
    await page.keyboard.press('Escape');
    await page.getByTestId('toggle-theme').click();
    await page.locator('.studio:not(.light)').waitFor();
    expect(await page.getByTestId('choose-file').innerText()).toContain('选择文件');
  } finally {
    await close();
  }
});

it('imports past broken files and keeps the current recording when every file fails', async () => {
  const { store, page, url, close } = await openWorkspace();
  try {
    await page.goto(url);
    await page.getByTestId('choose-file').waitFor();
    const picker = page.locator('input[type=file]');
    const report = page.getByTestId('import-report');
    const first = buildBB01Fixture('https://example.test');
    const last = buildBB03Fixture('https://example.test', 10);
    const mimeType = 'application/zip';
    const broken = { name: 'corrupt.rebug', mimeType, buffer: Buffer.from('invalid') };
    await picker.setInputFiles([
      { name: 'first.rebug', mimeType, buffer: Buffer.from(await packRebugBundle(first)) },
      broken,
      { ...broken, name: 'other.txt' },
      { name: 'last.min.rebug', mimeType, buffer: Buffer.from(await packRebugBundle(last)) },
    ]);
    const selected = page.getByRole('heading', { name: last.manifest.title! });
    await selected.waitFor();
    expect(await report.innerText()).toContain('Imported 2 of 4');
    expect(await report.getByRole('listitem').count()).toBe(2);
    expect(await report.innerText()).toContain('corrupt.rebug');
    expect(await report.innerText()).toContain('other.txt');
    await report.getByRole('button').click();
    const search = page.getByTestId('workspace-search');
    await search.fill('example');
    await picker.setInputFiles(broken);
    await report.getByText('Imported 0 of 1').waitFor();
    expect(await selected.isVisible()).toBe(true);
    expect(await search.inputValue()).toBe('example');
    expect(await store.listBundles()).toHaveLength(2);
  } finally {
    await close();
  }
});

it('queues overlapping imports and keeps their errors visible on a narrow screen', async () => {
  const { page, url, close } = await openWorkspace('zh-CN');
  try {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto(url);
    await page.getByTestId('choose-file').waitFor();
    const picker = page.locator('input[type=file]');
    const report = page.getByTestId('import-report');
    const entry = buildBB01Fixture('https://example.test');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      '**/api/bundles',
      async (route) => {
        await gate;
        await route.fulfill({ status: 400 });
      },
      { times: 1 },
    );
    const mimeType = 'application/zip';
    const name = 'x'.repeat(140) + '.rebug';
    await picker.setInputFiles({ name, mimeType, buffer: Buffer.from('invalid') });
    await report.getByRole('progressbar').waitFor();
    await picker.setInputFiles({
      name: 'second.rebug',
      mimeType,
      buffer: Buffer.from(await packRebugBundle(entry)),
    });
    release();
    await page.getByRole('heading', { name: entry.manifest.title! }).waitFor();
    expect(await report.innerText()).toContain('已导入 1 个，共 2 个');
    expect(await report.innerText()).toContain(name);
    expect(await report.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  } finally {
    await close();
  }
});

it('retries list and detail failures without losing the selected recording', async () => {
  const { store, page, url, close } = await openWorkspace('zh-CN');
  try {
    const entry = await store.importBundle(
      await packRebugBundle(buildBB01Fixture('https://example.test')),
    );
    await page.route('**/api/bundles/list', (route) => route.fulfill({ status: 503 }), {
      times: 1,
    });
    await page.route('**/detail', (route) => route.fulfill({ status: 404 }), { times: 1 });
    await page.goto(url);
    await page.getByTestId('retry-list').click();
    await page.getByRole('heading', { name: '无法打开此复现包' }).waitFor();
    expect(await page.getByTestId('retry-detail').innerText()).toBe('重试');
    await page.getByTestId('retry-detail').click();
    await page.getByRole('heading', { name: entry.name }).waitFor();
    expect(await page.getByRole('alert').count()).toBe(0);
  } finally {
    await close();
  }
});

it('ignores late failures after another selection or a newer workspace refresh', async () => {
  const { store, page, url, close } = await openWorkspace();
  try {
    const older = await store.importBundle(
      await packRebugBundle(buildBB01Fixture('https://example.test')),
    );
    const current = await store.importBundle(
      await packRebugBundle(buildBB03Fixture('https://example.test', 10)),
    );
    await page.goto(url);
    const heading = page.getByRole('heading', { name: current.name });
    await heading.waitFor();

    // Hold both requests until the new selection has rendered.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const list = '**/api/bundles/list';
    const detail = '**/api/bundles/' + older.id + '/detail';
    for (const path of [list, detail]) {
      await page.route(
        path,
        async (route) => {
          await gate;
          await route.fulfill({ status: 503 });
        },
        { times: 1 },
      );
    }
    const refresh = page.getByTestId('refresh-workspace');
    const pendingList = page.waitForRequest(list);
    await refresh.click();
    await pendingList;
    const pendingDetail = page.waitForRequest(detail);
    await page.getByRole('button', { name: older.name }).click();
    await pendingDetail;
    await heading.waitFor({ state: 'detached' });
    const refreshed = page.waitForResponse(list);
    await refresh.click();
    expect((await refreshed).ok()).toBe(true);
    await page.getByRole('button', { name: current.name }).click();
    await heading.waitFor();
    const late = Promise.all([page.waitForResponse(list), page.waitForResponse(detail)]);
    release();
    for (const response of await late) await response.finished();
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() => requestAnimationFrame(() => done())),
        ),
    );
    expect(await heading.isVisible()).toBe(true);
    expect(await page.getByRole('alert').count()).toBe(0);
  } finally {
    await close();
  }
});
