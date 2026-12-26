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
