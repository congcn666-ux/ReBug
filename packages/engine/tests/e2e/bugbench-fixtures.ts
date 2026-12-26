import { PrivacySanitizer, computeCnIdCheckChar } from '@rebug/privacy';
import {
  REBUG_SCHEMA_VERSION,
  buildCausalGraph,
  type ActionEvent,
  type EnvironmentSnapshot,
  type LocatorBundle,
  type NetworkRecord,
  type RebugBundle,
} from '@rebug/protocol';

function loc(testId: string, tagName = 'button', role?: { role: string; name?: string }): LocatorBundle {
  return {
    tagName,
    testId,
    ...(role ? { role } : {}),
    cssSelector: `${tagName}[data-testid="${testId}"]`,
    xpath: `//${tagName}[@data-testid="${testId}"]`,
  };
}

function baseSnapshot(
  url: string,
  localStorage: Record<string, string> = {},
  id = 'chk_001',
  baseSeq = 0,
): EnvironmentSnapshot {
  return {
    id,
    baseSeq,
    url,
    viewport: { width: 1280, height: 800 },
    userAgent: 'Mozilla/5.0 Chrome/131.0',
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
    localStorage,
    sessionStorage: {},
    cookies: [],
  };
}

function makeBundle(
  bundleId: string,
  title: string,
  snapshot: EnvironmentSnapshot,
  actions: ActionEvent[],
  network: NetworkRecord[],
  oracle: RebugBundle['oracle'],
  checkpoints: EnvironmentSnapshot[] = [snapshot],
): RebugBundle {
  const causalGraph = buildCausalGraph(actions, network);
  return {
    manifest: {
      schemaVersion: REBUG_SCHEMA_VERSION,
      bundleId,
      title,
      createdAt: '2026-12-25T12:00:00.000Z',
      capturedBy: 'extension',
      toolVersion: '0.1.0',
      siteOrigin: new URL(snapshot.url).origin,
      actionCount: actions.length,
      networkCount: network.length,
      diagnosticCount: 0,
      inversionCount: causalGraph.responseOrderEdges.filter((e) => e.isInversion).length,
      sanitized: true,
      warnings: [],
    },
    snapshot,
    checkpoints,
    actions,
    network,
    diagnostics: [],
    causalGraph,
    oracle,
    privacyReport: {
      sanitized: true,
      pseudonymized: true,
      totalReplacements: 0,
      hitsByCategory: {},
      hits: [],
    },
    blobs: {},
    screenshots: {},
  };
}

/** BB-01: Search autocomplete race (input "苹果" -> Req1 slow, input "苹果手机" -> Req2 fast, Req2 finishes before Req1!) */
export function buildBB01Fixture(baseUrl: string): RebugBundle {
  const url = `${baseUrl}/bb01?mode=buggy`;
  const actions: ActionEvent[] = [
    {
      id: 'act_1',
      seq: 1,
      perfTime: 100,
      wallTime: 1700000000100,
      type: 'input',
      url,
      locator: loc('search-input', 'input'),
      value: '苹果',
    },
    {
      id: 'act_2',
      seq: 3,
      perfTime: 250,
      wallTime: 1700000000250,
      type: 'input',
      url,
      locator: loc('search-input', 'input'),
      value: '苹果手机',
    },
  ];
  const network: NetworkRecord[] = [
    {
      id: 'req_apple',
      url: `${baseUrl}/api/search?q=${encodeURIComponent('苹果')}`,
      method: 'GET',
      resourceType: 'fetch',
      requestHeaders: {},
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({
        query: '苹果',
        delayMs: 800,
        items: [{ id: 'p-apple-1', name: '红富士苹果 5kg 礼盒装', category: '水果生鲜', price: 59 }],
      }),
      startSeq: 2,
      endSeq: 6,
      startPerfTime: 120,
      endPerfTime: 920,
      durationMs: 800,
    },
    {
      id: 'req_iphone',
      url: `${baseUrl}/api/search?q=${encodeURIComponent('苹果手机')}`,
      method: 'GET',
      resourceType: 'fetch',
      requestHeaders: {},
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({
        query: '苹果手机',
        delayMs: 100,
        items: [{ id: 'p-phone-1', name: 'iPhone 17 Pro 256GB 钛金属', category: '苹果手机', price: 8999 }],
      }),
      startSeq: 4,
      endSeq: 5,
      startPerfTime: 270,
      endPerfTime: 370,
      durationMs: 100,
    },
  ];

  return makeBundle('bb01_search_race', 'BB-01 Search Autocomplete Race', baseSnapshot(url), actions, network, {
    kind: 'dom-state',
    locator: loc('search-result-list', 'ul'),
    matcher: 'contains-text',
    expectedBadValue: '红富士苹果',
  });
}

/** BB-02: Product detail quick switch stale overwrite (prod-a slow -> switch prod-b fast -> prod-a overwrites) */
export function buildBB02Fixture(baseUrl: string): RebugBundle {
  const url = `${baseUrl}/bb02?mode=buggy`;
  const actions: ActionEvent[] = [
    {
      id: 'act_sel_b',
      seq: 2,
      perfTime: 150,
      wallTime: 1700000000150,
      type: 'click',
      url,
      locator: loc('select-prod-b', 'button'),
    },
  ];
  const network: NetworkRecord[] = [
    {
      id: 'req_prod_a',
      url: `${baseUrl}/api/products/prod-a`,
      method: 'GET',
      resourceType: 'fetch',
      requestHeaders: {},
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({
        id: 'prod-a',
        name: '旗舰降噪耳机 Pro A',
        sku: 'SKU-AUDIO-A01',
        price: 1899,
        stock: 42,
        description: '慢接口商品 A',
      }),
      startSeq: 1,
      endSeq: 5,
      startPerfTime: 20,
      endPerfTime: 720,
      durationMs: 700,
    },
    {
      id: 'req_prod_b',
      url: `${baseUrl}/api/products/prod-b`,
      method: 'GET',
      resourceType: 'fetch',
      requestHeaders: {},
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({
        id: 'prod-b',
        name: '机械键盘客制化套件 B',
        sku: 'SKU-KEYB-B02',
        price: 699,
        stock: 15,
        description: '快接口商品 B',
      }),
      startSeq: 3,
      endSeq: 4,
      startPerfTime: 170,
      endPerfTime: 270,
      durationMs: 100,
    },
  ];

  return makeBundle('bb02_detail_switch', 'BB-02 Product Detail Race', baseSnapshot(url), actions, network, {
    kind: 'dom-state',
    locator: loc('detail-title', 'h3'),
    matcher: 'contains-text',
    expectedBadValue: '旗舰降噪耳机 Pro A',
  });
}

/** BB-03: Multi-step form crash with optional noise actions (great for Delta Debugging too!) */
export function buildBB03Fixture(baseUrl: string, noiseRounds = 0): RebugBundle {
  const url = `${baseUrl}/bb03?mode=buggy`;
  const actions: ActionEvent[] = [];
  let seq = 1;
  let perf = 100;

  for (let r = 0; r < noiseRounds; r++) {
    actions.push({
      id: `noise_filter_${r}`,
      seq: seq++,
      perfTime: (perf += 50),
      wallTime: 1700000000000 + perf,
      type: 'click',
      url,
      locator: loc('bb03-tab-filter', 'button'),
    });
    actions.push({
      id: `noise_sort_${r}`,
      seq: seq++,
      perfTime: (perf += 50),
      wallTime: 1700000000000 + perf,
      type: 'click',
      url,
      locator: loc('bb03-tab-sort', 'button'),
    });
    actions.push({
      id: `noise_overview_${r}`,
      seq: seq++,
      perfTime: (perf += 50),
      wallTime: 1700000000000 + perf,
      type: 'click',
      url,
      locator: loc('bb03-tab-overview', 'button'),
    });
  }

  actions.push(
    {
      id: 'act_tab_checkout',
      seq: seq++,
      perfTime: (perf += 50),
      wallTime: 1700000000000 + perf,
      type: 'click',
      url,
      locator: loc('bb03-tab-checkout', 'button'),
    },
    {
      id: 'act_shipping',
      seq: seq++,
      perfTime: (perf += 50),
      wallTime: 1700000000000 + perf,
      type: 'select',
      url,
      locator: loc('bb03-shipping', 'select'),
      value: 'express',
    },
    {
      id: 'act_coupon',
      seq: seq++,
      perfTime: (perf += 50),
      wallTime: 1700000000000 + perf,
      type: 'select',
      url,
      locator: loc('bb03-coupon', 'select'),
      value: 'VIP99',
    },
    {
      id: 'act_invoice',
      seq: seq++,
      perfTime: (perf += 50),
      wallTime: 1700000000000 + perf,
      type: 'change',
      url,
      locator: loc('bb03-invoice', 'input', { role: 'checkbox' }),
      value: 'true',
    },
    {
      id: 'act_checkout_btn',
      seq: seq++,
      perfTime: (perf += 50),
      wallTime: 1700000000000 + perf,
      type: 'click',
      url,
      locator: loc('bb03-checkout-btn', 'button'),
    },
  );

  return makeBundle('bb03_form_crash', 'BB-03 Deep Form TypeError', baseSnapshot(url), actions, [], {
    kind: 'js-error',
    messagePattern: "reading 'discount'",
  });
}

/** BB-04: Dirty localStorage cart snapshot crash */
export function buildBB04Fixture(baseUrl: string): RebugBundle {
  const url = `${baseUrl}/bb04?mode=buggy`;
  const snapshot = baseSnapshot(url, {
    rebug_cart_v1: JSON.stringify({
      version: 1,
      legacyItems: [{ sku: 'LEGACY-HEADSET-01', price: 399 }],
    }),
  });
  const actions: ActionEvent[] = [
    {
      id: 'act_open_cart',
      seq: 1,
      perfTime: 100,
      wallTime: 1700000000100,
      type: 'click',
      url,
      locator: loc('open-cart-checkout-btn', 'button'),
    },
  ];
  return makeBundle('bb04_dirty_cache', 'BB-04 Dirty LocalStorage Crash', snapshot, actions, [], {
    kind: 'js-error',
    messagePattern: 'reduce',
  });
}

/** BB-05: Privacy-sensitive order form — sanitized via PrivacySanitizer BEFORE replay! */
export function buildBB05RawFixture(baseUrl: string): RebugBundle {
  const url = `${baseUrl}/bb05?mode=buggy`;
  const rawPhone = '13912345678';
  const idPrefix = '11010519920518432';
  const rawId = `${idPrefix}${computeCnIdCheckChar(idPrefix)}`;
  const rawEmail = 'fictional.buyer@example-test.org';

  const actions: ActionEvent[] = [
    {
      id: 'act_phone',
      seq: 1,
      perfTime: 100,
      wallTime: 1700000000100,
      type: 'input',
      url,
      locator: loc('bb05-phone', 'input'),
      value: rawPhone,
    },
    {
      id: 'act_id',
      seq: 2,
      perfTime: 150,
      wallTime: 1700000000150,
      type: 'input',
      url,
      locator: loc('bb05-idcard', 'input'),
      value: rawId,
    },
    {
      id: 'act_email',
      seq: 3,
      perfTime: 200,
      wallTime: 1700000000200,
      type: 'input',
      url,
      locator: loc('bb05-email', 'input'),
      value: rawEmail,
    },
    {
      id: 'act_pwd',
      seq: 4,
      perfTime: 250,
      wallTime: 1700000000250,
      type: 'input',
      url,
      locator: loc('bb05-password', 'input'),
      value: '••••••••',
    },
    {
      id: 'act_submit',
      seq: 5,
      perfTime: 300,
      wallTime: 1700000000300,
      type: 'click',
      url,
      locator: loc('bb05-submit-btn', 'button'),
    },
  ];

  const network: NetworkRecord[] = [
    {
      id: 'req_privacy_order',
      url: `${baseUrl}/api/privacy-order`,
      method: 'POST',
      resourceType: 'fetch',
      requestHeaders: { 'content-type': 'application/json' },
      requestBody: JSON.stringify({
        phone: rawPhone,
        idCard: rawId,
        email: rawEmail,
        password: '••••••••',
        amount: 199,
      }),
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({
        ok: true,
        matchedPhone: rawPhone,
        originalAmount: 199,
        discount: 50,
        expectedFinalPrice: 149,
      }),
      startSeq: 6,
      endSeq: 7,
      startPerfTime: 320,
      endPerfTime: 400,
      durationMs: 80,
    },
  ];

  const rawBundle = makeBundle('bb05_privacy_order', 'BB-05 Privacy Order Bug', baseSnapshot(url), actions, network, {
    kind: 'dom-state',
    locator: loc('bb05-final-price', 'div'),
    matcher: 'contains-text',
    expectedBadValue: '¥249',
  });

  return rawBundle;
}

export function buildBB05SanitizedFixture(baseUrl: string): RebugBundle {
  return new PrivacySanitizer().sanitizeBundle(buildBB05RawFixture(baseUrl)).bundle;
}

/** BB-06: Rapid double-submit with out-of-order response causing duplicate charge & balance bounce */
export function buildBB06Fixture(baseUrl: string): RebugBundle {
  const url = `${baseUrl}/bb06?mode=buggy`;
  const actions: ActionEvent[] = [
    {
      id: 'act_sub_1',
      seq: 1,
      perfTime: 100,
      wallTime: 1700000000100,
      type: 'click',
      url,
      locator: loc('bb06-submit-btn', 'button'),
    },
    {
      id: 'act_sub_2',
      seq: 3,
      perfTime: 160,
      wallTime: 1700000000160,
      type: 'click',
      url,
      locator: loc('bb06-submit-btn', 'button'),
    },
  ];
  const network: NetworkRecord[] = [
    {
      id: 'req_sub_1',
      url: `${baseUrl}/api/submit-order`,
      method: 'POST',
      resourceType: 'fetch',
      requestHeaders: { 'content-type': 'application/json' },
      requestBody: JSON.stringify({ seq: 1, amount: 200, balance: 1000 }),
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({ ok: true, seq: 1, deducted: 200, remainingBalance: 800, delayMs: 600 }),
      startSeq: 2,
      endSeq: 6,
      startPerfTime: 110,
      endPerfTime: 710,
      durationMs: 600,
    },
    {
      id: 'req_sub_2',
      url: `${baseUrl}/api/submit-order`,
      method: 'POST',
      resourceType: 'fetch',
      requestHeaders: { 'content-type': 'application/json' },
      requestBody: JSON.stringify({ seq: 2, amount: 200, balance: 1000 }),
      responseStatus: 200,
      responseHeaders: { 'content-type': 'application/json' },
      responseBody: JSON.stringify({ ok: true, seq: 2, deducted: 200, remainingBalance: 600, delayMs: 100 }),
      startSeq: 4,
      endSeq: 5,
      startPerfTime: 170,
      endPerfTime: 270,
      durationMs: 100,
    },
  ];

  return makeBundle('bb06_double_submit', 'BB-06 Double Submit Race', baseSnapshot(url), actions, network, {
    kind: 'dom-state',
    locator: loc('bb06-status', 'div'),
    matcher: 'contains-text',
    expectedBadValue: '余额回弹错乱',
  });
}
