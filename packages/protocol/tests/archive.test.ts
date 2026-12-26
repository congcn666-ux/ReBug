import { unzipSync, zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  BLOB_REF_PREFIX,
  REBUG_SCHEMA_VERSION,
  RebugArchiveError,
  inspectRebugBundle,
  packRebugBundle,
  unpackRebugBundle,
  type RebugBundle,
} from '../src/index.js';

function createSampleBundle(largeBody: string): RebugBundle {
  const snapshot = {
    id: 'chk_001',
    baseSeq: 0,
    url: 'http://localhost:5173/products',
    viewport: { width: 1280, height: 720 },
    userAgent: 'Mozilla/5.0 Chrome/131.0',
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
    localStorage: { cart: '[]' },
    sessionStorage: { tab: 'all' },
    cookies: [{ name: 'sid', value: 'rebug_cookie_001', domain: 'localhost', path: '/' }],
  };

  return {
    manifest: {
      schemaVersion: REBUG_SCHEMA_VERSION,
      bundleId: 'bnd_race_001',
      title: 'Search Race Bug',
      createdAt: '2026-12-25T12:30:00.000Z',
      capturedBy: 'extension',
      toolVersion: '0.1.0',
      siteOrigin: 'http://localhost:5173',
      actionCount: 2,
      networkCount: 2,
      diagnosticCount: 1,
      inversionCount: 1,
      sanitized: true,
      warnings: [],
    },
    snapshot,
    checkpoints: [snapshot],
    actions: [
      {
        id: 'act_001',
        seq: 1,
        perfTime: 100,
        wallTime: 1700000000100,
        type: 'input',
        url: 'http://localhost:5173/products',
        value: '苹果',
        locator: {
          tagName: 'input',
          testId: 'search-input',
          cssSelector: 'input[data-testid="search-input"]',
          xpath: '//input[@data-testid="search-input"]',
        },
      },
      {
        id: 'act_002',
        seq: 3,
        perfTime: 300,
        wallTime: 1700000000300,
        type: 'input',
        url: 'http://localhost:5173/products',
        value: '苹果手机',
        locator: {
          tagName: 'input',
          testId: 'search-input',
          cssSelector: 'input[data-testid="search-input"]',
          xpath: '//input[@data-testid="search-input"]',
        },
      },
    ],
    network: [
      {
        id: 'req_001',
        url: 'http://localhost:5173/api/search?q=apple',
        method: 'GET',
        resourceType: 'fetch',
        requestHeaders: { accept: 'application/json' },
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: largeBody,
        startSeq: 2,
        endSeq: 6,
        startPerfTime: 110,
        endPerfTime: 910,
        durationMs: 800,
        triggeredByActionId: 'act_001',
      },
      {
        id: 'req_002',
        url: 'http://localhost:5173/api/search?q=iphone',
        method: 'GET',
        resourceType: 'fetch',
        requestHeaders: { accept: 'application/json' },
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: largeBody, // duplicate >20KB body to verify deduplication
        startSeq: 4,
        endSeq: 5,
        startPerfTime: 310,
        endPerfTime: 410,
        durationMs: 100,
        triggeredByActionId: 'act_002',
      },
    ],
    diagnostics: [
      {
        id: 'diag_001',
        seq: 7,
        perfTime: 920,
        wallTime: 1700000000920,
        kind: 'console-warn',
        message: 'stale search response applied',
      },
    ],
    causalGraph: {
      actionTriggers: [
        { actionId: 'act_001', requestId: 'req_001' },
        { actionId: 'act_002', requestId: 'req_002' },
      ],
      responseOrderEdges: [
        {
          beforeRequestId: 'req_002',
          afterRequestId: 'req_001',
          isInversion: true,
          overlapMs: 100,
          required: true,
        },
      ],
      responseBeforeAction: [],
    },
    oracle: {
      kind: 'dom-state',
      locator: {
        tagName: 'ul',
        testId: 'search-result-list',
        cssSelector: 'ul[data-testid="search-result-list"]',
        xpath: '//ul[@data-testid="search-result-list"]',
      },
      matcher: 'contains-text',
      expectedBadValue: '红富士苹果',
    },
    privacyReport: {
      sanitized: true,
      pseudonymized: true,
      totalReplacements: 1,
      hitsByCategory: { cookie: 1 },
      hits: [{ category: 'cookie', ruleName: 'cookie-header', fieldPath: 'snapshot.cookies[0]', count: 1 }],
    },
    blobs: {},
    screenshots: {
      'failure.png': new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 1, 2, 3]),
    },
  };
}

describe('@rebug/protocol archive codec', () => {
  it('round-trips a full bundle and deduplicates identical >16KB response bodies into one blob', async () => {
    const largeBody = JSON.stringify({ items: Array.from({ length: 1500 }, (_, i) => `item_${i}_abcdef`) });
    expect(largeBody.length).toBeGreaterThan(20_000);

    const original = createSampleBundle(largeBody);
    const packed = await packRebugBundle(original);

    // Inspect raw ZIP entries to verify deduplication
    const zipEntries = unzipSync(packed);
    const blobEntries = Object.keys(zipEntries).filter((k) => k.startsWith('blobs/'));
    expect(blobEntries).toHaveLength(1);
    expect(blobEntries[0]).toMatch(/^blobs\/sha256-[0-9a-f]{64}$/);
    expect(zipEntries['screenshots/failure.png']).toEqual(original.screenshots['failure.png']);

    // Unpack with default hydrateBlobs = true
    const unpacked = await unpackRebugBundle(packed);
    expect(unpacked.manifest).toEqual(original.manifest);
    expect(unpacked.snapshot).toEqual(original.snapshot);
    expect(unpacked.checkpoints).toEqual(original.checkpoints);
    expect(unpacked.actions).toEqual(original.actions);
    expect(unpacked.network).toEqual(original.network);
    expect(unpacked.diagnostics).toEqual(original.diagnostics);
    expect(unpacked.causalGraph).toEqual(original.causalGraph);
    expect(unpacked.oracle).toEqual(original.oracle);
    expect(unpacked.privacyReport).toEqual(original.privacyReport);
    expect(unpacked.screenshots['failure.png']).toEqual(original.screenshots['failure.png']);
    expect(unpacked.blobs).toEqual({});

    // Unpack with hydrateBlobs = false retains blob reference & exposes blobs map
    const dehydrated = await unpackRebugBundle(packed, { hydrateBlobs: false });
    expect(dehydrated.network[0]?.responseBody?.startsWith(BLOB_REF_PREFIX)).toBe(true);
    expect(dehydrated.network[1]?.responseBody).toBe(dehydrated.network[0]?.responseBody);
    expect(Object.keys(dehydrated.blobs)).toHaveLength(1);

    // Lightweight inspection matches counts
    const summary = inspectRebugBundle(packed);
    expect(summary.manifest.bundleId).toBe('bnd_race_001');
    expect(summary.blobCount).toBe(1);
    expect(summary.screenshotNames).toEqual(['failure.png']);
    expect(summary.causalSummary).toEqual({
      actionTriggerCount: 2,
      responseOrderEdgeCount: 1,
      inversionEdgeCount: 1,
      requiredRaceEdgeCount: 1,
      responseBeforeActionCount: 0,
    });
  });

  it('throws structured RebugArchiveError on corrupted ZIP, missing manifest, or incompatible version', async () => {
    await expect(unpackRebugBundle(new Uint8Array([1, 2, 3, 4]))).rejects.toMatchObject({
      name: 'RebugArchiveError',
      code: 'INVALID_ZIP',
    });

    const missingManifestZip = zipSync({ 'snapshot.json': strToU8('{}') });
    await expect(unpackRebugBundle(missingManifestZip)).rejects.toMatchObject({
      name: 'RebugArchiveError',
      code: 'MISSING_ENTRY',
    });

    const badVersionBundle = createSampleBundle('{"ok":true}');
    const validZip = await packRebugBundle(badVersionBundle);
    const entries = unzipSync(validZip);
    const badManifest = { ...badVersionBundle.manifest, schemaVersion: '2.0.0' };
    entries['manifest.json'] = strToU8(JSON.stringify(badManifest));
    const rezipped = zipSync(entries);

    try {
      await unpackRebugBundle(rezipped);
      expect.unreachable('should have thrown INCOMPATIBLE_VERSION');
    } catch (err) {
      expect(err).toBeInstanceOf(RebugArchiveError);
      expect((err as RebugArchiveError).code).toBe('INCOMPATIBLE_VERSION');
    }
  });
});
