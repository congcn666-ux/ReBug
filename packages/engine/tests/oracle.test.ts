import { describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import {
  OracleSignalCollector,
  computeStackFingerprint,
  evaluateBugOracle,
  matchOraclePattern,
} from '../src/index.js';

describe('@rebug/engine OracleEvaluator & Three-State Contract', () => {
  it('requires evidence of the HTTP endpoint before clearing the oracle', async () => {
    const collector = new OracleSignalCollector();
    const check = () => evaluateBugOracle(
      null,
      { kind: 'http-error', urlPattern: '/api/checkout', statusCodes: [500] },
      collector,
      { completedAllActions: true },
    );
    collector.recordHttpResponse('https://example.test/unrelated', 200);
    expect((await check()).status).toBe('INVALID');
    collector.recordHttpResponse('https://example.test/api/checkout', 200);
    expect((await check()).status).toBe('NOT_REPRODUCED');
  });

  it('computes identical stack fingerprints across different Vite build chunk hashes and origins', () => {
    const stackBuild1 = `TypeError: Cannot read properties of undefined (reading 'discount')
      at handleCheckout (http://localhost:5173/assets/index-DV21AyCM.js:142:29)
      at callCallback (http://localhost:5173/assets/vendor-88AAbbCC.js:901:12)
      at dispatch (http://localhost:5173/assets/vendor-88AAbbCC.js:950:5)`;

    const stackBuild2 = `TypeError: Cannot read properties of undefined (reading 'discount')
      at handleCheckout (https://staging.shop.com/assets/index-99ZZyyXX.js:148:31)
      at callCallback (https://staging.shop.com/assets/vendor-11FFeeDD.js:910:14)
      at dispatch (https://staging.shop.com/assets/vendor-11FFeeDD.js:960:9)`;

    const fp1 = computeStackFingerprint(stackBuild1);
    const fp2 = computeStackFingerprint(stackBuild2);
    expect(fp1).toBe('handleCheckout@index.js > callCallback@vendor.js > dispatch@vendor.js');
    expect(fp1).toBe(fp2);
  });

  it('supports js-error, console-error, and http-error oracles and regex patterns', async () => {
    const collector = new OracleSignalCollector();
    collector.recordPageError(
      "Cannot read properties of undefined (reading 'discount')",
      'TypeError\n  at handleCheckout (http://localhost:5173/assets/index-AbC12345.js:12:4)',
    );
    collector.recordConsoleError('Uncaught order state mismatch id=99123456');
    collector.recordHttpResponse('http://localhost:5173/api/checkout', 502);

    expect(matchOraclePattern('Error: timeout 500ms', '/timeout \\d+ms/i')).toBe(true);

    const rJs = await evaluateBugOracle(
      null,
      {
        kind: 'js-error',
        messagePattern: "reading 'discount'",
        stackFingerprint: 'handleCheckout@index.js',
      },
      collector,
      { completedAllActions: true },
    );
    expect(rJs.status).toBe('REPRODUCED');

    const rConsole = await evaluateBugOracle(
      null,
      { kind: 'console-error', pattern: 'order state mismatch' },
      collector,
      { completedAllActions: true },
    );
    expect(rConsole.status).toBe('REPRODUCED');

    const rHttp = await evaluateBugOracle(
      null,
      { kind: 'http-error', urlPattern: '/api/checkout', statusCodes: [500, 502] },
      collector,
      { completedAllActions: true },
    );
    expect(rHttp.status).toBe('REPRODUCED');
  });

  it('STRICTLY returns INVALID (never NOT_REPRODUCED) when action playback aborts early without hitting oracle', async () => {
    const collector = new OracleSignalCollector();

    const rAbort = await evaluateBugOracle(
      null,
      { kind: 'js-error', messagePattern: "reading 'discount'" },
      collector,
      { completedAllActions: false, failureError: 'Element locator timeout after 1500ms' },
    );
    expect(rAbort.status).toBe('INVALID');
    expect(rAbort.reason).toContain('locator timeout');

    // When all actions complete cleanly without error -> NOT_REPRODUCED
    const rClean = await evaluateBugOracle(
      null,
      { kind: 'js-error', messagePattern: "reading 'discount'" },
      collector,
      { completedAllActions: true },
    );
    expect(rClean.status).toBe('NOT_REPRODUCED');
  });

  it('evaluates dom-state and custom-script oracles via mocked Playwright Page interface', async () => {
    const collector = new OracleSignalCollector();

    const fakeLocator = {
      first: () => fakeLocator,
      waitFor: async () => undefined,
      textContent: async () => '红富士苹果 5kg 礼盒装',
      getAttribute: async () => 'error-state',
    };
    const fakePage = {
      locator: () => fakeLocator,
      getByRole: () => fakeLocator,
      getByLabel: () => fakeLocator,
      getByPlaceholder: () => fakeLocator,
      getByText: () => fakeLocator,
      evaluate: async (fn: (src: string) => unknown, src: string) => fn(src),
    } as unknown as Page;

    const rDomHit = await evaluateBugOracle(
      fakePage,
      {
        kind: 'dom-state',
        locator: {
          tagName: 'ul',
          testId: 'search-result-list',
          cssSelector: 'ul[data-testid="search-result-list"]',
          xpath: '//ul',
        },
        matcher: 'contains-text',
        expectedBadValue: '红富士苹果',
      },
      collector,
      { completedAllActions: true },
    );
    expect(rDomHit.status).toBe('REPRODUCED');

    const rDomMiss = await evaluateBugOracle(
      fakePage,
      {
        kind: 'dom-state',
        locator: {
          tagName: 'ul',
          testId: 'search-result-list',
          cssSelector: 'ul[data-testid="search-result-list"]',
          xpath: '//ul',
        },
        matcher: 'contains-text',
        expectedBadValue: 'iPhone 17 Pro',
      },
      collector,
      { completedAllActions: true },
    );
    expect(rDomMiss.status).toBe('NOT_REPRODUCED');

    const rCustom = await evaluateBugOracle(
      fakePage,
      { kind: 'custom-script', predicateSource: 'return 1 + 1 === 2;' },
      collector,
      { completedAllActions: true },
    );
    expect(rCustom.status).toBe('REPRODUCED');
  });
});
