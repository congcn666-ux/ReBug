import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import type { ActionEvent, DiagnosticEvent } from '@rebug/protocol';
import {
  LogicalClock,
  installDiagnosticsHook,
  installFetchHook,
  installNavigationHook,
  installXhrHook,
  type RawNetEvent,
} from '../src/index.js';

function createDeferred<T>() {
  let resolve!: (val: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('@rebug/capture-core Fetch Hook', () => {
  it('leaves application ReadableStream untouched, records race inversion seq accurately, and restores original fetch on uninstall', async () => {
    const clock = new LogicalClock();
    const events: RawNetEvent[] = [];

    const d1 = createDeferred<Response>();
    const d2 = createDeferred<Response>();

    const mockFetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('q=apple')) return d1.promise;
      return d2.promise;
    });

    const targetGlobal = {
      fetch: mockFetch as unknown as typeof fetch,
      location: { href: 'http://localhost:5173/products' },
    } as unknown as typeof globalThis & { location?: { href?: string } };

    const uninstall = installFetchHook(clock, (e) => events.push(e), { targetGlobal });

    // Re-entrant install should be a no-op
    const noopUninstall = installFetchHook(clock, (e) => events.push(e), { targetGlobal });
    noopUninstall();

    // Start req1 then req2
    const p1 = targetGlobal.fetch('/api/search?q=apple');
    const p2 = targetGlobal.fetch('/api/search?q=iphone');

    // Resolve req2 BEFORE req1 (inversion!)
    d2.resolve(
      new Response(JSON.stringify({ query: 'iphone' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const res2 = await p2;
    // Application MUST still be able to consume response.json() cleanly!
    expect(await res2.json()).toEqual({ query: 'iphone' });

    d1.resolve(
      new Response(JSON.stringify({ query: 'apple' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const res1 = await p1;
    expect(await res1.json()).toEqual({ query: 'apple' });

    // Wait a microtask tick for async cloned body reads
    await new Promise((r) => setTimeout(r, 10));

    const starts = events.filter((e) => e.kind === 'net-start');
    const ends = events.filter((e) => e.kind === 'net-end');
    expect(starts).toHaveLength(2);
    expect(ends).toHaveLength(2);

    const req1Start = starts.find((e) => e.url.includes('q=apple'))!;
    const req2Start = starts.find((e) => e.url.includes('q=iphone'))!;
    const req1End = ends.find((e) => e.id === req1Start.id)!;
    const req2End = ends.find((e) => e.id === req2Start.id)!;

    // Inversion invariant: req1 started before req2, but req2 ended before req1
    expect(req1Start.startSeq).toBeLessThan(req2Start.startSeq);
    expect(req2End.endSeq).toBeLessThan(req1End.endSeq);
    expect(req1End.responseBody).toBe('{"query":"apple"}');
    expect(req2End.responseBody).toBe('{"query":"iphone"}');

    // Uninstall restores exact original fetch reference
    uninstall();
    expect(targetGlobal.fetch).toBe(mockFetch);
  });

  it('skips binary response bodies, truncates oversized text bodies, and captures AbortError', async () => {
    const clock = new LogicalClock();
    const events: RawNetEvent[] = [];

    const hugeText = 'x'.repeat(3000);
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('binary')) {
        return new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      if (url.includes('huge')) {
        return new Response(hugeText, {
          status: 200,
          headers: { 'content-type': 'text/plain' },
        });
      }
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    });

    const targetGlobal = {
      fetch: mockFetch as unknown as typeof fetch,
      location: { href: 'http://localhost:5173/' },
    } as unknown as typeof globalThis & { location?: { href?: string } };

    const uninstall = installFetchHook(clock, (e) => events.push(e), {
      targetGlobal,
      maxBodyBytes: 1024,
    });

    await targetGlobal.fetch('/img/binary.png');
    await targetGlobal.fetch('/api/huge');
    await expect(targetGlobal.fetch('/api/aborted')).rejects.toThrow('aborted');
    await new Promise((r) => setTimeout(r, 10));

    const ends = events.filter((e) => e.kind === 'net-end');
    const errs = events.filter((e) => e.kind === 'net-error');

    expect(ends[0]?.responseBody).toBeUndefined(); // binary skipped
    expect(ends[1]?.truncated).toBe(true);
    expect(ends[1]?.responseBody?.length).toBeLessThanOrEqual(1024);
    expect(errs).toHaveLength(1);
    expect(errs[0]?.errorText).toContain('AbortError');

    uninstall();
    expect(targetGlobal.fetch).toBe(mockFetch);
  });
});

describe('@rebug/capture-core XHR Hook', () => {
  it('captures XHR lifecycle and restores original prototype methods on uninstall', () => {
    class MockXhr extends EventTarget {
      status = 200;
      responseType = '';
      responseText = '{"ok":true}';
      open(_method: string, _url: string) {}
      setRequestHeader(_k: string, _v: string) {}
      getAllResponseHeaders() {
        return 'content-type: application/json\r\nx-trace: 123\r\n';
      }
      send(_body?: unknown) {
        this.dispatchEvent(new Event('load'));
      }
    }

    const origOpen = MockXhr.prototype.open;
    const origSetHeader = MockXhr.prototype.setRequestHeader;
    const origSend = MockXhr.prototype.send;

    const clock = new LogicalClock();
    const events: RawNetEvent[] = [];
    const uninstall = installXhrHook(clock, (e) => events.push(e), {
      targetXhr: MockXhr as unknown as typeof XMLHttpRequest,
      targetGlobal: { location: { href: 'http://localhost:5173/' } } as unknown as typeof globalThis & {
        location?: { href?: string };
      },
    });

    const xhr = new MockXhr();
    xhr.open('POST', '/api/xhr-test');
    xhr.setRequestHeader('X-Custom', 'val');
    xhr.send('{"a":1}');

    expect(events).toHaveLength(2);
    expect(events[0]?.kind).toBe('net-start');
    expect(events[1]?.kind).toBe('net-end');
    if (events[0]?.kind === 'net-start' && events[1]?.kind === 'net-end') {
      expect(events[0].url).toBe('http://localhost:5173/api/xhr-test');
      expect(events[0].requestHeaders['X-Custom']).toBe('val');
      expect(events[1].responseBody).toBe('{"ok":true}');
      expect(events[1].endSeq).toBeGreaterThan(events[0].startSeq);
    }

    uninstall();
    expect(MockXhr.prototype.open).toBe(origOpen);
    expect(MockXhr.prototype.setRequestHeader).toBe(origSetHeader);
    expect(MockXhr.prototype.send).toBe(origSend);
  });
});

describe('@rebug/capture-core Diagnostics & Navigation Hooks', () => {
  it('captures console.error, console.warn, and window error events and restores on uninstall', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost:5173/home',
    });
    const clock = new LogicalClock();
    const diags: DiagnosticEvent[] = [];

    const origErr = vi.fn();
    const origWarn = vi.fn();
    const mockConsole = { error: origErr, warn: origWarn } as unknown as Console;

    const uninstall = installDiagnosticsHook(clock, (d) => diags.push(d), {
      targetWindow: dom.window as unknown as Window & typeof globalThis,
      targetConsole: mockConsole,
    });

    mockConsole.error('boom', new TypeError('cannot read discount'));
    mockConsole.warn('deprecation notice');

    expect(origErr).toHaveBeenCalledTimes(1);
    expect(origWarn).toHaveBeenCalledTimes(1);
    expect(diags).toHaveLength(2);
    expect(diags[0]?.kind).toBe('console-error');
    expect(diags[0]?.message).toContain('cannot read discount');
    expect(diags[1]?.kind).toBe('console-warn');

    uninstall();
    expect(mockConsole.error).toBe(origErr);
    expect(mockConsole.warn).toBe(origWarn);
  });

  it('captures pushState, replaceState, and hashchange navigations and restores history methods', () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'http://localhost:5173/products',
    });
    const win = dom.window as unknown as Window & typeof globalThis;
    const origPush = win.history.pushState;
    const origReplace = win.history.replaceState;

    const clock = new LogicalClock();
    const navs: ActionEvent[] = [];
    const uninstall = installNavigationHook(clock, (a) => navs.push(a), { targetWindow: win });

    win.history.pushState({}, '', '/products/42');
    win.history.replaceState({}, '', '/products/42?tab=reviews');
    win.location.hash = '#bottom';
    win.dispatchEvent(new win.Event('hashchange'));

    expect(navs.map((n) => n.url)).toEqual([
      'http://localhost:5173/products/42',
      'http://localhost:5173/products/42?tab=reviews',
      'http://localhost:5173/products/42?tab=reviews#bottom',
    ]);

    uninstall();
    expect(win.history.pushState).toBe(origPush);
    expect(win.history.replaceState).toBe(origReplace);
  });
});
