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
