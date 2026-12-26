import { describe, expect, it } from 'vitest';
import { unpackRebugBundle } from '@rebug/protocol';
import { TabSessionManager } from '../src/shared/tab-store.js';

describe('@rebug/extension TabSessionManager', () => {
  it('redacts the download name and only includes a specifically selected screenshot', async () => {
    const manager = new TabSessionManager();
    manager.beginDocument(1, 'synthetic');
    manager.addScreenshot(1, 'failure.png', new Uint8Array([1, 2]));
    const key = manager.getStatus(1).screenshotKey!;
    expect(key).toBeTruthy();
    const title = '搜索 test.name@example.test';
    const byDefault = await manager.exportArchive(1, { title });
    expect(byDefault.filename).toContain('搜索');
    expect(byDefault.filename).not.toContain('test-name');
    expect(byDefault.bundle.manifest.title).not.toContain('test.name@example.test');
    expect((await unpackRebugBundle(byDefault.bytes)).screenshots).toEqual({});
    const selected = await manager.exportArchive(1, { screenshotKey: key });
    expect((await unpackRebugBundle(selected.bytes)).screenshots['failure.png']).toEqual(
      new Uint8Array([1, 2]),
    );
    manager.addScreenshot(1, 'failure.png', new Uint8Array([3, 4]));
    expect(manager.getStatus(1).screenshotKey).not.toBe(key);
    const replaced = await manager.exportArchive(1, { screenshotKey: key });
    expect((await unpackRebugBundle(replaced.bytes)).screenshots).toEqual({});
    manager.clearTab(1);
    expect(manager.getStatus(1).screenshotKey).toBeNull();
  });

  it('invalidates pending responses, cookies and screenshot writers across pause and clear', () => {
    const manager = new TabSessionManager();
    manager.beginDocument(1, 'fixture');
    const initial = manager.captureToken(1);
    manager.ingestMessage(1, {
      type: 'net',
      event: {
        kind: 'net-start',
        id: 'pending',
        method: 'GET',
        url: 'https://example.test',
        resourceType: 'fetch',
        requestHeaders: {},
        startSeq: 1,
        startPerfTime: 1,
      },
    });
    expect(manager.getStatus(1).inFlightCount).toBe(1);
    manager.setRecording(1, false);
    expect(manager.captureToken(1)).toBeUndefined();
    expect(manager.getStatus(1).inFlightCount).toBe(0);
    manager.ingestMessage(1, {
      type: 'oracle-picked',
      oracle: { kind: 'console-error', pattern: 'not recorded' },
    });
    expect(manager.getStatus(1).oracle).toBeNull();
    manager.setRecording(1, true);
    const resumed = manager.captureToken(1);
    expect(resumed).toBeDefined();
    expect(resumed).not.toBe(initial);
    manager.ingestMessage(1, {
      type: 'net',
      event: {
        kind: 'net-end',
        id: 'pending',
        responseStatus: 200,
        responseHeaders: {},
        endSeq: 2,
        endPerfTime: 5,
      },
    });
    expect(manager.getStatus(1).networkCount).toBe(0);
    manager.setExtraCookies(1, [
      { name: 'test', value: 'sample', domain: 'example.test', path: '/' },
    ]);
    manager.addScreenshot(1, 'failure.png', new Uint8Array([1, 2, 3]));
    manager.clearTab(1);
    expect(manager.captureToken(1)).not.toBe(resumed);
    const { bundle } = manager.buildSanitizedBundle(1);
    expect(bundle.snapshot.cookies).toEqual([]);
    expect(bundle.screenshots).toEqual({});
    manager.removeTab(1);
    expect(manager.captureToken(1)).toBeUndefined();
  });

  it('counts only errors still in the retained window after resizing', () => {
    const manager = new TabSessionManager(120_000);
    for (const [i, perfTime] of [0, 20_000, 40_000, 60_000].entries()) {
      manager.ingestMessage(1, {
        type: 'diag',
        event: {
          id: 'err' + i,
          seq: i + 1,
          perfTime,
          wallTime: 100_000 + perfTime,
          kind: 'console-error',
          message: 'Sample ' + i,
        },
      });
    }
    expect(manager.getStatus(1).errorCount).toBe(4);
    manager.setWindowMs(1, 30_000);
    expect(manager.getStatus(1)).toMatchObject({
      errorCount: 3,
      diagnosticCount: 3,
      epochCount: 3,
    });
    manager.setWindowMs(1, Number.NaN);
    expect(manager.getStatus(1).windowMs).toBe(30_000);
    expect(manager.buildSanitizedBundle(1).bundle.diagnostics).toHaveLength(3);
  });

  it('keeps a reconnect but isolates a replacement document and keeps recording preferences', () => {
    const manager = new TabSessionManager();
    manager.beginDocument(1, 'a');
    manager.setWindowMs(1, 120000);
    manager.setOracle(1, { kind: 'console-error', pattern: 'First page' });
    manager.setRecording(1, false);
    expect(manager.beginDocument(1, 'a')).toBe(false);
    expect(manager.getStatus(1).oracle).toMatchObject({ pattern: 'First page' });
    expect(manager.beginDocument(1, 'b')).toBe(true);
    expect(manager.getStatus(1)).toMatchObject({
      oracle: null,
      recording: false,
      windowMs: 120000,
      epochCount: 0,
    });
  });

  it('isolates per-tab buffers, merges HttpOnly cookies, sanitizes PII, and exports valid .rebug archive', async () => {
    const manager = new TabSessionManager(60_000);

    manager.ingestMessage(101, {
      type: 'checkpoint',
      perfTime: 0,
      snapshot: {
        id: 'chk_1',
        baseSeq: 0,
        url: 'http://localhost:5173/bb01',
        viewport: { width: 1280, height: 720 },
        userAgent: 'Chrome/131',
        locale: 'zh-CN',
        timezone: 'Asia/Shanghai',
        localStorage: { userPhone: '13912345678' },
        sessionStorage: {},
        cookies: [],
      },
    });

    manager.setExtraCookies(101, [
      {
        name: 'http_only_sid',
        value: 'raw_secret_session_cookie_888',
        domain: 'localhost',
        path: '/',
        httpOnly: true,
      },
    ]);

    manager.ingestMessage(101, {
      type: 'action',
      action: {
        id: 'act_1',
        seq: 1,
        perfTime: 100,
        wallTime: 1700000000100,
        type: 'input',
        url: 'http://localhost:5173/bb01',
        value: '苹果',
      },
    });

    manager.ingestMessage(101, {
      type: 'net',
      event: {
        kind: 'net-start',
        id: 'req_1',
        url: 'http://localhost:5173/api/search?q=apple',
        method: 'GET',
        resourceType: 'fetch',
        requestHeaders: { Authorization: 'Bearer super_secret_token' },
        startSeq: 2,
        startPerfTime: 120,
      },
    });
    manager.ingestMessage(101, {
      type: 'net',
      event: {
        kind: 'net-end',
        id: 'req_1',
        endSeq: 3,
        endPerfTime: 220,
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: '{"phone":"13912345678"}',
      },
    });

    const diagRes = manager.ingestMessage(101, {
      type: 'diag',
      event: {
        id: 'diag_1',
        seq: 4,
        perfTime: 250,
        wallTime: 1700000000250,
        kind: 'js-error',
        message: 'TypeError: boom',
      },
    });
    expect(diagRes.isError).toBe(true);

    // Tab 202 remains completely isolated
    expect(manager.getStatus(202).actionCount).toBe(0);
    expect(manager.getStatus(101).errorCount).toBe(1);

    const exported = await manager.exportArchive(101, { title: 'Search Race' });
    expect(exported.filename).toBe('search-race.rebug');

    const unpacked = await unpackRebugBundle(exported.bytes);
    expect(unpacked.manifest.capturedBy).toBe('extension');
    expect(unpacked.manifest.sanitized).toBe(true);
    expect(unpacked.snapshot.cookies).toHaveLength(1);
    expect(unpacked.snapshot.cookies[0]?.httpOnly).toBe(true);
    expect(unpacked.oracle.kind).toBe('js-error');

    const json = JSON.stringify(unpacked);
    expect(json).not.toContain('13912345678');
    expect(json).not.toContain('raw_secret_session_cookie_888');
    expect(json).not.toContain('super_secret_token');

    manager.removeTab(101);
    expect(manager.getStatus(101).actionCount).toBe(0);
  });
});
