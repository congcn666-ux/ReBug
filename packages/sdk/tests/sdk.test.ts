import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import { unpackRebugBundle } from '@rebug/protocol';
import { captureBugReport, destroyReBug, getActiveSession, initReBug } from '../src/index.js';

describe('@rebug/sdk embeddable capture SDK', () => {
  it('initializes capture, mounts Shadow DOM widget, sanitizes PII, and invokes custom onExport callback', async () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <input data-testid="search-input" type="text" />
        <button data-testid="go-btn">搜索</button>
      </body></html>`,
      { url: 'http://localhost:5173/bb01' },
    );
    const win = dom.window as unknown as Window & typeof globalThis;
    const doc = dom.window.document;

    win.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ phone: '13912345678', ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const onExport = vi.fn();
    initReBug({
      showWidget: true,
      targetWindow: win,
      targetDocument: doc,
      onExport,
    });

    expect(getActiveSession()).not.toBeNull();
    const widgetHost = doc.querySelector('[data-rebug-ui="sdk-widget"]');
    expect(widgetHost).not.toBeNull();

    // Perform user interaction & network request
    const input = doc.querySelector('[data-testid="search-input"]') as HTMLInputElement;
    input.value = '13912345678';
    input.dispatchEvent(new win.Event('input', { bubbles: true }));
    await win.fetch('/api/search?phone=13912345678');
    await new Promise((r) => setTimeout(r, 15));

    // Programmatic captureBugReport
    const archive = await captureBugReport({ title: 'SDK Test' });
    const unpacked = await unpackRebugBundle(archive.bytes);
    expect(unpacked.manifest.capturedBy).toBe('sdk');
    expect(unpacked.manifest.sanitized).toBe(true);
    expect(JSON.stringify(unpacked)).not.toContain('13912345678');

    // Trigger export via Shadow DOM floating widget button
    const fab = widgetHost!.shadowRoot!.querySelector('.rb-fab') as HTMLButtonElement;
    fab.click();
    const exportBtn = widgetHost!.shadowRoot!.querySelector('[data-export]') as HTMLButtonElement;
    exportBtn.click();
    await new Promise((r) => setTimeout(r, 30));

    expect(onExport).toHaveBeenCalledTimes(1);
    const [blob, summary] = onExport.mock.calls[0]!;
    expect(blob).toBeInstanceOf(Blob);
    expect(summary.filename).toMatch(/\.rebug$/);

    // Clean teardown removes widget and stops session
    destroyReBug();
    expect(getActiveSession()).toBeNull();
    expect(doc.querySelector('[data-rebug-ui="sdk-widget"]')).toBeNull();
  });
});
