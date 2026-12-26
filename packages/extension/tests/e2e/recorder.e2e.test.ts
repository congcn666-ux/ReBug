import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { chromium, type Page } from 'playwright';
import { expect, it } from 'vitest';
import { unpackRebugBundle } from '@rebug/protocol';
import type {
  ExportBundleResponse,
  TabStatusSummary,
  UiToBgRequest,
} from '../../src/shared/messages.js';

const extension = resolve('packages/extension/.output/chrome-mv3');
const executablePath = process.env.REBUG_TEST_CHROMIUM || chromium.executablePath();

async function rpc<T>(panel: Page, request: UiToBgRequest) {
  return panel.evaluate(async (message) => {
    const api = (globalThis as typeof globalThis & { chrome: typeof browser }).chrome;
    return api.runtime.sendMessage(message);
  }, request) as Promise<T>;
}

async function launchRecorder(locale = 'en-US') {
  const context = await chromium.launchPersistentContext('', {
    executablePath,
    headless: true,
    locale,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  context.setDefaultTimeout(10000);
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/search?')) {
      res.setHeader('Content-Type', 'application/json');
      res.end('{"ok":true}');
      return;
    }
    res.setHeader('Content-Type', 'text/html;charset=utf-8');
    res.end(`<!doctype html><html><body><input data-testid="query">
      <script>
      document.querySelector('input').oninput = async e => {
        const value = e.target.value;
        const response = await fetch('/search?q=' + encodeURIComponent(value));
        if ((await response.json()).ok) document.body.dataset.done = value;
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
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a local HTTP listener');
    const url = 'http://127.0.0.1:' + address.port;
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extensionUrl = 'chrome-extension://' + new URL(worker.url()).host;
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto(url);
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
    return { page, panel, tabId, status, enter, exported, close, url, extensionUrl };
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
    } finally {
      await close();
    }
  },
);
