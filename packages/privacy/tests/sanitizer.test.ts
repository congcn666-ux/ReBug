import { describe, expect, it } from 'vitest';
import { REBUG_SCHEMA_VERSION, type RebugBundle } from '@rebug/protocol';
import {
  PrivacySanitizer,
  computeCnIdCheckChar,
  computeLuhnCheckDigit,
  isValidBankCardLuhn,
  isValidCnIdCard,
  isValidCnMobile,
} from '../src/index.js';

// Synthetic test-only PII samples (all fictional!)
const FAKE_PHONE_1 = '13912345678';
const FAKE_PHONE_2 = '15887654321';
const FAKE_ID_PREFIX = '11010519920518432';
const FAKE_ID_CARD = `${FAKE_ID_PREFIX}${computeCnIdCheckChar(FAKE_ID_PREFIX)}`;
const FAKE_CARD_PREFIX = '622202123456789';
const FAKE_BANK_CARD = `${FAKE_CARD_PREFIX}${computeLuhnCheckDigit(FAKE_CARD_PREFIX)}`;
const FAKE_EMAIL = 'test.alice@example-corp.test';
const FAKE_JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJ1c2VySWQiOiI5OTk5OSIsInJvbGUiOiJhZG1pbiJ9.abcdef1234567890';
const FAKE_API_KEY = 'sk_live_fictional_key_99887766';
const FAKE_COOKIE = 'sess_secret_9876543210';
const FAKE_PASSWORD = 'MyFictionalPassword!99';
const SAFE_SKU_NUMBER = '9000123456789012'; // Not a valid Luhn payment card prefix (starts with 9)
const SAFE_NON_ID_18 = '110105199205184320'; // Deliberately wrong GB 11643 check digit

function createRichPiiBundle(): RebugBundle {
  const snapshot = {
    id: 'chk_001',
    baseSeq: 0,
    url: `http://localhost:5173/checkout?phone=${FAKE_PHONE_1}&sku=${SAFE_SKU_NUMBER}`,
    viewport: { width: 1280, height: 720 },
    userAgent: 'Mozilla/5.0 Chrome/131.0',
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
    localStorage: {
      authToken: FAKE_JWT,
      profile: JSON.stringify({
        phone: FAKE_PHONE_1,
        email: FAKE_EMAIL,
        productCode: SAFE_SKU_NUMBER,
      }),
    },
    sessionStorage: {
      apiKey: FAKE_API_KEY,
    },
    cookies: [{ name: 'session_id', value: FAKE_COOKIE, domain: 'localhost', path: '/' }],
  };

  return {
    manifest: {
      schemaVersion: REBUG_SCHEMA_VERSION,
      bundleId: 'bnd_pii_001',
      createdAt: '2026-12-25T12:00:00.000Z',
      capturedBy: 'extension',
      toolVersion: '0.1.0',
      siteOrigin: 'http://localhost:5173',
      actionCount: 3,
      networkCount: 2,
      diagnosticCount: 1,
      inversionCount: 0,
      sanitized: false,
      warnings: [],
    },
    snapshot,
    checkpoints: [snapshot],
    actions: [
      {
        id: 'act_1',
        seq: 1,
        perfTime: 100,
        wallTime: 1700000000100,
        type: 'input',
        url: 'http://localhost:5173/checkout',
        value: FAKE_PHONE_1,
        locator: {
          tagName: 'input',
          testId: 'phone-input',
          cssSelector: 'input[data-testid="phone-input"]',
          xpath: '//input[@data-testid="phone-input"]',
        },
      },
      {
        id: 'act_2',
        seq: 2,
        perfTime: 200,
        wallTime: 1700000000200,
        type: 'input',
        url: 'http://localhost:5173/checkout',
        value: FAKE_PASSWORD,
        locator: {
          tagName: 'input',
          testId: 'password-input',
          cssSelector: 'input[type="password"]',
          xpath: '//input[@type="password"]',
        },
      },
      {
        id: 'act_3',
        seq: 3,
        perfTime: 300,
        wallTime: 1700000000300,
        type: 'input',
        url: 'http://localhost:5173/checkout',
        value: `${FAKE_ID_CARD} / ${FAKE_BANK_CARD} / ${SAFE_NON_ID_18}`,
        locator: {
          tagName: 'input',
          testId: 'notes-input',
          cssSelector: 'input[data-testid="notes-input"]',
          xpath: '//input[@data-testid="notes-input"]',
        },
      },
    ],
    network: [
      {
        id: 'req_1',
        url: `http://localhost:5173/api/order?phone=${FAKE_PHONE_1}&backup=${FAKE_PHONE_2}`,
        method: 'POST',
        resourceType: 'fetch',
        requestHeaders: {
          Authorization: `Bearer ${FAKE_JWT}`,
          'X-Api-Key': FAKE_API_KEY,
          Cookie: `session_id=${FAKE_COOKIE}`,
        },
        requestBody: JSON.stringify({
          phone: FAKE_PHONE_1,
          idCard: FAKE_ID_CARD,
          bankCard: FAKE_BANK_CARD,
          email: FAKE_EMAIL,
          password: FAKE_PASSWORD,
          sku: SAFE_SKU_NUMBER,
          customOrderNo: 'ORD-202612250001',
        }),
        responseStatus: 200,
        responseHeaders: {
          'content-type': 'application/json',
          'set-cookie': `session_id=${FAKE_COOKIE}; HttpOnly`,
        },
        responseBody: JSON.stringify({
          matchedPhone: FAKE_PHONE_1,
          ownerEmail: FAKE_EMAIL,
          receipt: `Receipt for ${FAKE_PHONE_1} card ${FAKE_BANK_CARD}`,
          sku: SAFE_SKU_NUMBER,
        }),
        startSeq: 4,
        endSeq: 5,
        startPerfTime: 320,
        endPerfTime: 420,
        durationMs: 100,
      },
      {
        id: 'req_2',
        url: 'http://localhost:5173/api/verify',
        method: 'POST',
        resourceType: 'xhr',
        requestHeaders: { 'content-type': 'application/x-www-form-urlencoded' },
        requestBody: `phone=${FAKE_PHONE_1}&email=${encodeURIComponent(FAKE_EMAIL)}`,
        responseStatus: 200,
        responseBody: `ok:${FAKE_PHONE_2}`,
        startSeq: 6,
        endSeq: 7,
        startPerfTime: 500,
        endPerfTime: 550,
        durationMs: 50,
      },
    ],
    diagnostics: [
      {
        id: 'diag_1',
        seq: 8,
        perfTime: 560,
        wallTime: 1700000000560,
        kind: 'console-error',
        message: `Validation error for ${FAKE_PHONE_1} (${FAKE_EMAIL})`,
      },
    ],
    causalGraph: {
      actionTriggers: [],
      responseOrderEdges: [],
      responseBeforeAction: [],
    },
    oracle: {
      kind: 'dom-state',
      locator: {
        tagName: 'div',
        testId: 'error-banner',
        cssSelector: 'div[data-testid="error-banner"]',
        xpath: '//div[@data-testid="error-banner"]',
      },
      matcher: 'contains-text',
      expectedBadValue: `Invalid discount for ${FAKE_PHONE_1}`,
    },
    privacyReport: {
      sanitized: false,
      pseudonymized: false,
      totalReplacements: 0,
      hitsByCategory: {},
      hits: [],
    },
    blobs: {},
    screenshots: {},
  };
}

describe('@rebug/privacy validators', () => {
  it('includes the report title in local redaction and preview', () => {
    const input = createRichPiiBundle();
    input.manifest.title = `Checkout for ${FAKE_EMAIL}`;
    const { bundle, report, previewDiffs } = new PrivacySanitizer().sanitizeBundle(input);
    expect(bundle.manifest.title).toContain('Checkout for ');
    expect(bundle.manifest.title).not.toContain(FAKE_EMAIL);
    expect(input.manifest.title).toContain(FAKE_EMAIL);
    expect(JSON.stringify(report)).not.toContain(FAKE_EMAIL);
    expect(previewDiffs.some((d) => d.fieldPath === 'manifest.title')).toBe(true);
  });

  it('validates CN mobile, GB 11643 ID card, and Luhn bank cards accurately', () => {
    expect(isValidCnMobile(FAKE_PHONE_1)).toBe(true);
    expect(isValidCnMobile('12345678901')).toBe(false);

    expect(isValidCnIdCard(FAKE_ID_CARD)).toBe(true);
    expect(isValidCnIdCard(SAFE_NON_ID_18)).toBe(false);

    expect(isValidBankCardLuhn(FAKE_BANK_CARD)).toBe(true);
    expect(isValidBankCardLuhn(SAFE_SKU_NUMBER)).toBe(false);
  });
});

describe('@rebug/privacy PrivacySanitizer', () => {
  it('eliminates 100% of raw PII while preserving cross-field referential consistency and format validity', () => {
    const original = createRichPiiBundle();
    const sanitizer = new PrivacySanitizer({
      whitelistKeys: ['sku', 'productCode'],
      customValueRules: [
        {
          name: 'internal-order-no',
          category: 'orderNo',
          regex: /\bORD-\d{12}\b/g,
          format: (idx) => `ORD-00000000000${idx}`,
        },
      ],
    });

    const { bundle, report, previewDiffs } = sanitizer.sanitizeBundle(original);

    // 1. Zero plaintext PII anywhere in the serialized output bundle (including privacyReport!)
    const serialized = JSON.stringify(bundle);
    const forbiddenSecrets = [
      FAKE_PHONE_1,
      FAKE_PHONE_2,
      FAKE_ID_CARD,
      FAKE_BANK_CARD,
      FAKE_EMAIL,
      FAKE_JWT,
      FAKE_API_KEY,
      FAKE_COOKIE,
      FAKE_PASSWORD,
      'ORD-202612250001',
    ];
    for (const secret of forbiddenSecrets) {
      expect(serialized).not.toContain(secret);
    }

    // 2. Non-sensitive business IDs & invalid-checksum lookalikes are NOT falsely corrupted
    expect(serialized).toContain(SAFE_SKU_NUMBER);
    expect(serialized).toContain(SAFE_NON_ID_18);

    // 3. Consistency-preserving pseudonymization: same phone number maps identically across ALL locations
    const maskedPhoneFromInput = bundle.actions[0]!.value!;
    expect(isValidCnMobile(maskedPhoneFromInput)).toBe(true);

    const req1Url = new URL(bundle.network[0]!.url);
    expect(req1Url.searchParams.get('phone')).toBe(maskedPhoneFromInput);
    expect(req1Url.searchParams.get('backup')).not.toBe(maskedPhoneFromInput);
    expect(isValidCnMobile(req1Url.searchParams.get('backup')!)).toBe(true);

    const req1Body = JSON.parse(bundle.network[0]!.requestBody!) as Record<string, string>;
    const resp1Body = JSON.parse(bundle.network[0]!.responseBody!) as Record<string, string>;
    expect(req1Body.phone).toBe(maskedPhoneFromInput);
    expect(resp1Body.matchedPhone).toBe(maskedPhoneFromInput);
    expect(isValidCnIdCard(req1Body.idCard!)).toBe(true);
    expect(isValidBankCardLuhn(req1Body.bankCard!)).toBe(true);
    expect(req1Body.customOrderNo).toBe('ORD-000000000001');

    // Oracle expectedBadValue also uses the exact same pseudonym so replay oracle keeps matching!
    if (bundle.oracle.kind === 'dom-state') {
      expect(bundle.oracle.expectedBadValue).toBe(`Invalid discount for ${maskedPhoneFromInput}`);
    }

    // 4. Privacy report and preview diffs are populated and report contains zero raw secrets
    expect(report.sanitized).toBe(true);
    expect(report.pseudonymized).toBe(true);
    expect(report.totalReplacements).toBeGreaterThan(15);
    expect(previewDiffs.length).toBeGreaterThan(10);
    expect(JSON.stringify(report)).not.toContain(FAKE_PHONE_1);
    expect(bundle.manifest.sanitized).toBe(true);

    // 5. Original input bundle was NOT mutated
    expect(original.actions[0]!.value).toBe(FAKE_PHONE_1);
  });
});
