import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { expect, it } from 'vitest';
import { Replayer } from '@rebug/engine';
import { unpackRebugBundle } from '@rebug/protocol';
import type {
  ExportBundleResponse,
  TabStatusSummary,
  UiToBgRequest,
} from '../../src/shared/messages.js';

const extension = resolve('packages/extension/.output/chrome-mv3');
const executablePath = process.env.REBUG_TEST_CHROMIUM || chromium.executablePath();

async function rpc<T>(panel: Page, request: UiToBgRequest & { documentKey?: string }): Promise<T> {
  const documentKey =
    request.type === 'get-status'
      ? undefined
      : (await rpc<TabStatusSummary>(panel, { type: 'get-status', tabId: request.tabId }))
          .documentKey;
  return panel.evaluate(
    async (message) => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      return api.runtime.sendMessage(message);
    },
    { documentKey, ...request },
  ) as Promise<T>;
}

async function launchRecorder(locale = 'en-US') {
  const context = await chromium.launchPersistentContext('', {
    executablePath,
    headless: true,
    locale,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  context.setDefaultTimeout(10000);
  let holdFirst = true;
  let releaseFirst: (() => void) | undefined;
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/search?')) {
      res.setHeader('Content-Type', 'application/json');
      if (holdFirst && req.url === '/search?q=slow') {
        releaseFirst = () => {
          holdFirst = false;
          res.end('{"ok":true}');
        };
      } else res.end('{"ok":true}');
      return;
    }
    res.setHeader('Content-Type', 'text/html;charset=utf-8');
    res.end(`<!doctype html><html><body><input data-testid="query">
      <script>
      document.querySelector('input').oninput = async e => {
        const value = e.target.value;
        const response = await fetch('/search?q=' + encodeURIComponent(value));
        if (!(await response.json()).ok) return;
        if (value === 'slow' && e.target.value !== value) {
          if (location.search === '?mode=fixed') return;
          console.error('Stale search response');
        }
        document.body.dataset.done = value;
      };
      </script></body></html>`);
  });
  const errors: string[] = [];
  context.on('weberror', (error) => errors.push(error.error().message));
  async function close() {
    await context.close();
    if (server.listening) await new Promise<void>((done) => server.close(() => done()));
    expect(errors).toEqual([]);
  }
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extensionUrl = 'chrome-extension://' + new URL(worker.url()).host;
    const page = context.pages()[0] ?? (await context.newPage());
    let url: string;
    for (let attempt = 0; ; attempt++) {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Expected a local HTTP listener');
      url = 'http://127.0.0.1:' + address.port;
      try {
        await page.goto(url);
        break;
      } catch (error) {
        // Some Windows dynamic port ranges overlap Chromium's restricted ports.
        if (attempt >= 4 || !String(error).includes('ERR_UNSAFE_PORT')) throw error;
        await new Promise<void>((done) => server.close(() => done()));
      }
    }
    const panel = await context.newPage();
    await panel.setViewportSize({ width: 380, height: 600 });
    await panel.goto(extensionUrl + '/popup.html');
    // Extension documents opened as test tabs initially have focus. Return focus
    // to the fixture so the panel sees the same active tab as a real popup.
    await page.bringToFront();
    const tabId = await panel.evaluate(async () => {
      const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
      const id = (await api.tabs.query({ active: true, currentWindow: true }))[0]?.id;
      if (id === undefined) throw new Error('No active fixture tab');
      return id;
    });
    const status = () => rpc<TabStatusSummary>(panel, { type: 'get-status', tabId });
    async function enter(value: string) {
      await page.getByTestId('query').fill(value);
      await page.waitForFunction((expected) => document.body.dataset.done === expected, value);
    }
    async function exported() {
      const result = await rpc<ExportBundleResponse>(panel, {
        type: 'export-bundle',
        tabId,
        title: 'Test recording',
      });
      expect(result.ok).toBe(true);
      const bytes = Buffer.from(result.base64, 'base64');
      expect(result.byteLength).toBe(bytes.length);
      return unpackRebugBundle(bytes);
    }
    return {
      page,
      panel,
      tabId,
      status,
      enter,
      exported,
      close,
      url,
      extensionUrl,
      release: () => releaseFirst?.(),
    };
  } catch (error) {
    await close();
    throw error;
  }
}

// Branded browsers may refuse unpacked extensions. CI installs full Chromium.
const extensionTest = it.skipIf(
  !process.env.CI && !process.env.REBUG_TEST_CHROMIUM && !existsSync(executablePath),
);

extensionTest(
  'isolates drafts and redaction previews and recovers after an unsupported tab',
  async () => {
    const { page, panel, tabId, url, status, enter, close } = await launchRecorder();
    try {
      await enter('first');
      const title = panel.getByRole('textbox').nth(0);
      const keys = panel.getByRole('textbox').nth(1);
      const preview = panel.getByRole('button', { name: /Preview/ });
      const result = panel.getByText(/items? redacted locally/);
      await title.fill('First draft');
      await keys.fill('sku');
      await preview.click();
      await result.waitFor();
      await keys.fill('orderId');
      await result.waitFor({ state: 'hidden' });
      await preview.click();
      await result.waitFor();
      await enter('updated');
      await result.waitFor({ state: 'hidden' });
      await preview.click();
      await result.waitFor();

      const other = await page.context().newPage();
      await other.bringToFront();
      await panel.getByRole('alert').waitFor();
      expect(await title.count()).toBe(0);
      expect(await rpc(panel, { type: 'clear-buffer', tabId })).toEqual({
        ok: false,
        code: 'changed',
      });
      expect((await status()).actionCount).toBe(2);

      await other.goto(url + '/another');
      expect(await title.inputValue()).toBe('');
      expect(await keys.inputValue()).toBe('');
      expect(await result.count()).toBe(0);
      await title.fill('Second draft');
      await keys.fill('product');
      await other.reload();
      await expect.poll(() => title.inputValue(), { timeout: 8000 }).toBe('');
      expect(await keys.inputValue()).toBe('');
      await page.bringToFront();
      await panel.getByRole('button', { name: 'Pause', exact: true }).click();
      await expect.poll(status).toMatchObject({ recording: false, actionCount: 2 });
    } finally {
      await close();
    }
  },
);

extensionTest(
  'picks a DOM oracle with the keyboard in the selected language without recording picker interactions',
  async () => {
    const { page, panel, status, close, exported, extensionUrl } = await launchRecorder();
    try {
      await panel.goto(extensionUrl + '/sidepanel.html');
      await page.bringToFront();
      await panel.getByRole('combobox', { name: 'Language' }).selectOption('zh-CN');
      const picker = panel.getByRole('button', { name: /点选/ });
      const field = page.getByTestId('query');
      await field.focus();
      await picker.click();
      await page.getByText(/点击异常元素/).waitFor();
      await field.press('Enter');
      const dialog = page.getByRole('dialog');
      await dialog.waitFor();
      expect(await dialog.getByRole('combobox', { name: '匹配规则' }).inputValue()).toBe('exists');
      expect(await dialog.getByRole('combobox').evaluate((el) => el.matches(':focus'))).toBe(true);
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      expect(await field.evaluate((el) => el.matches(':focus'))).toBe(true);
      await picker.click();
      await page.getByText(/点击异常元素/).waitFor();
      await field.press('Enter');
      await dialog.getByRole('button', { name: '确认标注异常' }).click();
      await expect
        .poll(status)
        .toMatchObject({ oracle: { kind: 'dom-state', matcher: 'exists' }, actionCount: 0 });
      expect((await exported()).oracle).toMatchObject({
        kind: 'dom-state',
        locator: { testId: 'query' },
      });
      await picker.click();
      await page.getByText(/点击异常元素/).waitFor();
      await panel.getByRole('button', { name: '暂停录制' }).click();
      await page.getByText(/点击异常元素/).waitFor({ state: 'hidden' });
    } finally {
      await close();
    }
  },
);

extensionTest(
  'keeps narrow panels usable and confirms destructive actions after a real download',
  async () => {
    const { panel, page, status, enter, extensionUrl, close } = await launchRecorder();
    try {
      await enter('sample-input');
      await panel.goto(extensionUrl + '/sidepanel.html');
      await page.bringToFront();
      await panel.setViewportSize({ width: 270, height: 650 });
      const title = panel.getByRole('textbox', { name: 'Bug title' });
      await title.fill('Checkout sample@example.test');
      await panel.getByRole('button', { name: 'Preview' }).click();
      await panel.getByText('manifest.title').waitFor();
      expect(await panel.getByText('1 item redacted locally').count()).toBe(1);
      expect(await panel.locator('body').innerText()).not.toContain('sample-input');
      const fits = () => panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      expect(await fits()).toBe(true);
      const downloadReady = panel.waitForEvent('download');
      await panel.getByRole('button', { name: 'Export .rebug' }).click();
      const download = await downloadReady;
      expect(download.suggestedFilename()).not.toContain('sample');
      const bundle = await unpackRebugBundle(await readFile(await download.path()));
      expect(bundle.manifest.title).not.toContain('sample@example.test');
      expect(bundle.actions.map((a) => a.value)).toEqual(['sample-input']);
      await panel.getByRole('combobox', { name: 'Language' }).selectOption('zh-CN');
      expect(await panel.locator('html').getAttribute('lang')).toBe('zh-CN');
      expect(await fits()).toBe(true);
      const clear = panel.getByRole('button', { name: '清空', exact: true });
      await clear.click();
      const dialog = panel.getByRole('dialog');
      await dialog.waitFor();
      expect(
        await dialog.getByRole('button', { name: '取消' }).evaluate((el) => el.matches(':focus')),
      ).toBe(true);
      await panel.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
      expect(await clear.evaluate((el) => el.matches(':focus'))).toBe(true);
      expect((await status()).actionCount).toBe(1);
      await clear.click();
      await dialog.getByRole('button', { name: '确认清空' }).click();
      await expect.poll(status).toMatchObject({ actionCount: 0 });
    } finally {
      await close();
    }
  },
);

extensionTest('replays an exported response inversion against buggy and fixed pages', async () => {
  const { page, enter, release, status, exported, close, url } = await launchRecorder();
  try {
    const received = page.waitForRequest((request) => request.url().endsWith('/search?q=slow'));
    await page.getByTestId('query').fill('slow');
    await received;
    await enter('fast');
    await expect.poll(status).toMatchObject({ networkCount: 1, inFlightCount: 1 });
    release();
    await expect.poll(status).toMatchObject({ networkCount: 2, inFlightCount: 0, errorCount: 1 });
    const bundle = await exported();
    expect(bundle.manifest.inversionCount).toBe(1);
    expect(bundle.oracle).toMatchObject({
      kind: 'console-error',
      pattern: 'Stale search response',
    });
    const order = ['fast', 'slow'].map(
      (q) => bundle.network.find((r) => r.url.endsWith('?q=' + q))!.id,
    );
    const browser = await chromium.launch({ executablePath, headless: true });
    try {
      const replayer = new Replayer();
      for (const mode of ['mock', 'live'] as const) {
        const result = await replayer.replayBundle(bundle, { browser, mode });
        expect(result.status, result.reason).toBe('REPRODUCED');
        expect(result.deliveryOrder).toEqual(order);
      }
      const fixed = await replayer.replayBundle(bundle, {
        browser,
        mode: 'mock',
        targetBaseUrl: url + '?mode=fixed',
      });
      expect(fixed.status, fixed.reason).toBe('NOT_REPRODUCED');
      expect(fixed.deliveryOrder).toEqual(order);
    } finally {
      await browser.close();
    }
  } finally {
    await close();
  }
});

extensionTest('freezes capture when paused and takes a new checkpoint after clearing', async () => {
  const { page, panel, tabId, enter, status, exported, close, url } = await launchRecorder();
  const record = (recording: boolean) =>
    rpc<TabStatusSummary>(panel, { type: 'set-recording', tabId, recording });
  try {
    await enter('before');
    await expect.poll(status).toMatchObject({ actionCount: 1, networkCount: 1 });
    expect((await record(false)).recording).toBe(false);
    await enter('paused');
    await page.evaluate(() => {
      console.error('During pause');
      history.replaceState({}, '', '/paused');
    });
    const frozen = await exported();
    expect(frozen.actions.map((a) => a.value)).toEqual(['before']);
    expect(frozen.network).toHaveLength(1);
    expect(frozen.diagnostics).toHaveLength(0);
    expect(frozen.checkpoints?.some((cp) => cp.url.endsWith('/paused'))).toBe(false);
    expect((await record(true)).recording).toBe(true);
    await enter('resumed');
    await expect.poll(status).toMatchObject({ actionCount: 2, networkCount: 2, errorCount: 0 });
    await page.evaluate(() => console.error('Immediately before clear'));
    await expect.poll(status).toMatchObject({ errorCount: 1 });
    const cleared = await rpc<TabStatusSummary>(panel, { type: 'clear-buffer', tabId });
    expect(cleared).toMatchObject({
      actionCount: 0,
      networkCount: 0,
      epochCount: 1,
      errorCount: 0,
    });
    await enter('fresh');
    await expect.poll(status).toMatchObject({ actionCount: 1, networkCount: 1 });
    const fresh = await exported();
    expect(fresh.snapshot.url).toBe(url + '/paused');
    expect(fresh.actions.map((a) => a.value)).toEqual(['fresh']);
    expect(fresh.screenshots['failure.png']).toBeUndefined();
  } finally {
    await close();
  }
});

extensionTest(
  'starts a clean document after full navigation while retaining SPA actions',
  async () => {
    const { page, panel, tabId, enter, exported, status, close, url } = await launchRecorder();
    try {
      await enter('first');
      await page.evaluate(() => {
        console.error('Only on the first page');
        history.pushState({}, '', '/route');
      });
      await expect.poll(status).toMatchObject({ actionCount: 2, networkCount: 1, errorCount: 1 });
      const { documentKey } = await status();
      const before = await exported();
      expect(before.actions.map((a) => a.type)).toEqual(['input', 'navigate']);
      expect(new Set(before.actions.map((a) => a.id)).size).toBe(2);
      await page.goto(url + '/second');
      await expect
        .poll(status)
        .toMatchObject({ actionCount: 0, networkCount: 0, errorCount: 0, epochCount: 1 });
      expect((await status()).documentKey).not.toBe(documentKey);
      await enter('second');
      expect(
        await rpc(panel, {
          type: 'clear-buffer',
          tabId,
          documentKey,
        }),
      ).toEqual({ ok: false, code: 'changed' });
      await expect.poll(status).toMatchObject({ actionCount: 1, networkCount: 1 });
      const after = await exported();
      expect(after.snapshot.url).toBe(url + '/second');
      expect(after.actions.map((a) => a.value)).toEqual(['second']);
      expect(after.diagnostics).toEqual([]);
      expect(after.screenshots['failure.png']).toBeUndefined();
      expect(after.causalGraph.actionTriggers).toHaveLength(1);
    } finally {
      await close();
    }
  },
);

extensionTest(
  'captures a real document with the built MV3 extension and exports a readable recording',
  async () => {
    const fixture = await launchRecorder();
    const { page, status, enter, exported, close, url } = fixture;
    try {
      await enter('apple');
      await enter('phone');
      await page.evaluate(() => console.error('Synthetic recorder error'));
      await expect.poll(status).toMatchObject({
        recording: true,
        actionCount: 2,
        networkCount: 2,
        errorCount: 1,
        inFlightCount: 0,
      });
      const result = await exported();
      expect(result.manifest).toMatchObject({
        siteOrigin: url,
        capturedBy: 'extension',
        sanitized: true,
      });
      expect(result.actions.map((a) => a.value)).toEqual(['apple', 'phone']);
      expect(result.network.map((n) => n.responseStatus)).toEqual([200, 200]);
      expect(result.causalGraph.actionTriggers).toEqual(
        result.actions.map((action, i) => ({
          actionId: action.id,
          requestId: result.network[i]!.id,
        })),
      );
      expect(result.actions[0]!.seq).toBeLessThan(result.network[0]!.startSeq);
      expect(result.network[0]!.startSeq).toBeLessThan(result.actions[1]!.seq);
      expect(result.actions[1]!.seq).toBeLessThan(result.network[1]!.startSeq);
      expect(
        new Set([
          ...result.actions.map((a) => a.seq),
          ...result.network.flatMap((n) => [n.startSeq, n.endSeq]),
          ...result.diagnostics.map((d) => d.seq),
        ]).size,
      ).toBe(7);
      expect(result.oracle.kind).toBe('console-error');
      const resized = await rpc<TabStatusSummary>(fixture.panel, {
        type: 'set-window-ms',
        tabId: fixture.tabId,
        windowMs: 120_000,
      });
      expect(resized).toMatchObject({
        windowMs: 120_000,
        actionCount: 2,
        networkCount: 2,
        errorCount: 1,
        diagnosticCount: 1,
      });
      const again = await exported();
      expect(again.actions).toEqual(result.actions);
      expect(again.network).toEqual(result.network);
      expect(again.causalGraph).toEqual(result.causalGraph);
    } finally {
      await close();
    }
  },
);
