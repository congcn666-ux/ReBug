import { describe, expect, it } from 'vitest';
import {
  ActionEventSchema,
  BugOracleSchema,
  BundleManifestSchema,
  CausalGraphSchema,
  EnvironmentSnapshotSchema,
  LocatorBundleSchema,
  NetworkRecordSchema,
  OracleStatusSchema,
  PrivacyReportSchema,
  REBUG_SCHEMA_VERSION,
  RebugBundleSchema,
  WorkspaceIndexSchema,
  isCompatibleSchemaVersion,
  parseSchemaVersion,
  validateBundleManifest,
} from '../src/index.js';

const validLocator = {
  tagName: 'input',
  testId: 'search-input',
  role: { role: 'textbox', name: '搜索商品' },
  placeholder: '搜索商品...',
  cssSelector: 'input[data-testid="search-input"]',
  xpath: '//input[@data-testid="search-input"]',
  boundingBox: { x: 10, y: 20, width: 240, height: 36 },
};

const validSnapshot = {
  id: 'chk_001',
  baseSeq: 0,
  url: 'http://localhost:5173/products',
  viewport: { width: 1280, height: 720 },
  userAgent: 'Mozilla/5.0 Chrome/131.0',
  locale: 'zh-CN',
  timezone: 'Asia/Shanghai',
  localStorage: { theme: 'dark' },
  sessionStorage: {},
  cookies: [{ name: 'sid', value: 'rebug_cookie_001', domain: 'localhost', path: '/' }],
};

describe('@rebug/protocol version helpers', () => {
  it('parses valid semver and rejects invalid strings', () => {
    expect(parseSchemaVersion('1.0.0')).toEqual({ major: 1, minor: 0, patch: 0 });
    expect(parseSchemaVersion('1.2.3')).toEqual({ major: 1, minor: 2, patch: 3 });
    expect(parseSchemaVersion('v1.0.0')).toBeNull();
    expect(parseSchemaVersion('1.0')).toBeNull();
  });

  it('checks major/minor schema compatibility', () => {
    expect(isCompatibleSchemaVersion('1.0.0', '1.0.0')).toBe(true);
    expect(isCompatibleSchemaVersion('1.0.5', '1.0.0')).toBe(true);
    expect(isCompatibleSchemaVersion('1.1.0', '1.0.0')).toBe(false);
    expect(isCompatibleSchemaVersion('2.0.0', '1.0.0')).toBe(false);
    expect(isCompatibleSchemaVersion('1.1.0', '1.2.0')).toBe(true);
  });
});

describe('@rebug/protocol schemas', () => {
  it('validates LocatorBundle and rejects missing cssSelector', () => {
    expect(LocatorBundleSchema.parse(validLocator).testId).toBe('search-input');
    expect(() =>
      LocatorBundleSchema.parse({ tagName: 'div', xpath: '//div' }),
    ).toThrowError();
  });

  it('validates ActionEvent and rejects negative seq or unknown action type', () => {
    const parsed = ActionEventSchema.parse({
      id: 'act_001',
      seq: 1,
      perfTime: 120.5,
      wallTime: 1700000000000,
      type: 'input',
      url: 'http://localhost:5173/products',
      locator: validLocator,
      value: '苹果',
    });
    expect(parsed.type).toBe('input');
    expect(() =>
      ActionEventSchema.parse({
        id: 'act_bad',
        seq: -1,
        perfTime: 10,
        wallTime: 1700000000000,
        type: 'click',
        url: 'http://localhost:5173',
      }),
    ).toThrowError();
    expect(() =>
      ActionEventSchema.parse({
        id: 'act_bad2',
        seq: 1,
        perfTime: 10,
        wallTime: 1700000000000,
        type: 'hover',
        url: 'http://localhost:5173',
      }),
    ).toThrowError();
  });

  it('validates NetworkRecord and enforces endSeq >= startSeq and endPerfTime >= startPerfTime', () => {
    const validNet = NetworkRecordSchema.parse({
      id: 'req_001',
      url: 'http://localhost:5173/api/search?q=apple',
      method: 'GET',
      resourceType: 'fetch',
      requestHeaders: { accept: 'application/json' },
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: '{"items":[]}',
      startSeq: 2,
      endSeq: 5,
      startPerfTime: 130,
      endPerfTime: 930,
      durationMs: 800,
    });
    expect(validNet.durationMs).toBe(800);

    expect(() =>
      NetworkRecordSchema.parse({
        ...validNet,
        startSeq: 10,
        endSeq: 5,
      }),
    ).toThrowError(/endSeq/);

    expect(() =>
      NetworkRecordSchema.parse({
        ...validNet,
        startPerfTime: 500,
        endPerfTime: 400,
      }),
    ).toThrowError(/endPerfTime/);
  });

  it('validates all 5 BugOracle union variants and rejects malformed ones', () => {
    expect(
      BugOracleSchema.parse({
        kind: 'js-error',
        messagePattern: 'Cannot read properties of undefined',
        stackFingerprint: 'checkout@app.js',
      }).kind,
    ).toBe('js-error');

    expect(
      BugOracleSchema.parse({
        kind: 'console-error',
        pattern: 'Uncaught',
      }).kind,
    ).toBe('console-error');

    expect(
      BugOracleSchema.parse({
        kind: 'http-error',
        urlPattern: '/api/order',
        statusCodes: [500, 502],
      }).kind,
    ).toBe('http-error');

    expect(
      BugOracleSchema.parse({
        kind: 'dom-state',
        locator: validLocator,
        matcher: 'contains-text',
        expectedBadValue: '红富士苹果',
      }).kind,
    ).toBe('dom-state');

    expect(
      BugOracleSchema.parse({
        kind: 'custom-script',
        predicateSource: 'return document.title.includes("Error");',
      }).kind,
    ).toBe('custom-script');

    expect(() =>
      BugOracleSchema.parse({
        kind: 'http-error',
        urlPattern: '/api/order',
        statusCodes: [],
      }),
    ).toThrowError();
  });

  it('validates three-state OracleStatus', () => {
    expect(OracleStatusSchema.parse('REPRODUCED')).toBe('REPRODUCED');
    expect(OracleStatusSchema.parse('NOT_REPRODUCED')).toBe('NOT_REPRODUCED');
    expect(OracleStatusSchema.parse('INVALID')).toBe('INVALID');
    expect(() => OracleStatusSchema.parse('PASS')).toThrowError();
  });

  it('validates EnvironmentSnapshot, CausalGraph, PrivacyReport, WorkspaceIndex, and full RebugBundle', () => {
    expect(EnvironmentSnapshotSchema.parse(validSnapshot).viewport.width).toBe(1280);

    const causalGraph = CausalGraphSchema.parse({
      actionTriggers: [{ actionId: 'act_001', requestId: 'req_001' }],
      responseOrderEdges: [
        {
          beforeRequestId: 'req_002',
          afterRequestId: 'req_001',
          isInversion: true,
          overlapMs: 220,
          required: true,
        },
      ],
      responseBeforeAction: [{ requestId: 'req_002', actionId: 'act_003' }],
    });
    expect(causalGraph.responseOrderEdges[0]?.isInversion).toBe(true);

    const privacyReport = PrivacyReportSchema.parse({
      sanitized: true,
      pseudonymized: true,
      totalReplacements: 2,
      hitsByCategory: { phone: 2 },
      hits: [
        {
          category: 'phone',
          ruleName: 'cn-mobile',
          fieldPath: 'actions[0].value',
          count: 2,
        },
      ],
    });
    expect(privacyReport.totalReplacements).toBe(2);

    const manifest = validateBundleManifest({
      schemaVersion: REBUG_SCHEMA_VERSION,
      bundleId: 'bnd_001',
      createdAt: '2026-12-25T12:00:00.000Z',
      capturedBy: 'extension',
      toolVersion: '0.1.0',
      siteOrigin: 'http://localhost:5173',
      actionCount: 1,
      networkCount: 0,
      diagnosticCount: 0,
      inversionCount: 1,
      sanitized: true,
    });
    expect(manifest.warnings).toEqual([]);

    expect(() =>
      validateBundleManifest({
        ...manifest,
        schemaVersion: '2.0.0',
      }),
    ).toThrowError(/Incompatible/);

    const fullBundle = RebugBundleSchema.parse({
      manifest,
      snapshot: validSnapshot,
      checkpoints: [validSnapshot],
      actions: [],
      network: [],
      diagnostics: [],
      causalGraph,
      oracle: { kind: 'console-error', pattern: 'boom' },
      privacyReport,
      screenshots: { 'failure.png': new Uint8Array([137, 80, 78, 71]) },
    });
    expect(fullBundle.screenshots['failure.png']?.length).toBe(4);

    const wsIndex = WorkspaceIndexSchema.parse({
      version: 1,
      bundles: [
        {
          id: 'bnd_001',
          name: 'search-race.rebug',
          filePath: '~/.rebug/bundles/search-race.rebug',
          addedAt: '2026-12-25T12:00:00.000Z',
          siteOrigin: 'http://localhost:5173',
          oracleKind: 'dom-state',
          actionCount: 2,
          raceEdgeCount: 1,
        },
      ],
    });
    expect(wsIndex.bundles[0]?.lastVerifyStatus).toBe('unverified');
    expect(() => BundleManifestSchema.parse({ ...manifest, createdAt: 'not-a-date' })).toThrowError();
  });
});
