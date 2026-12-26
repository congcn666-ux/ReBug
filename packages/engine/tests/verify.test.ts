import { expect, it } from 'vitest';
import { assessRound, FixVerifier, type ReplayResult } from '../src/index.js';
import { buildBB01Fixture } from './e2e/bugbench-fixtures.js';

function clean(): ReplayResult {
  return {
    status: 'NOT_REPRODUCED',
    reason: 'no match',
    elapsedMs: 1,
    actionsTotal: 2,
    actionsExecuted: 2,
    matchedStrategies: {},
    deliveryOrder: [],
    barrierWarnings: [],
    oracleResult: {
      status: 'NOT_REPRODUCED',
      reason: 'no match',
      newPageErrors: [],
      newHttp5xx: [],
    },
  };
}
const bundle = buildBB01Fixture('https://example.test');

it('rejects invalid, partial and degraded replays even with no oracle match', () => {
  for (const change of [
    { status: 'INVALID' as const },
    { actionsExecuted: 1 },
    { barrierWarnings: ['timeout'] },
  ]) {
    expect(assessRound(bundle, { ...clean(), ...change }, 1).verdict).toBe('BROKEN_TEST');
  }
});
it('detects new uncaught errors and unexpected HTTP failures independently', () => {
  const js = clean();
  js.oracleResult.newPageErrors.push({ message: 'unexpected', fingerprint: '' });
  expect(assessRound(bundle, js, 1).verdict).toBe('STILL_FAILING');
  const http = clean();
  http.oracleResult.newHttp5xx.push({ url: bundle.network[0]!.url, status: 503 });
  expect(assessRound(bundle, http, 1).verdict).toBe('STILL_FAILING');
  const recorded = structuredClone(bundle);
  recorded.network[0]!.responseStatus = 503;
  expect(assessRound(recorded, http, 1).verdict).toBe('FIXED');
  http.oracleResult.newHttp5xx.push({ ...http.oracleResult.newHttp5xx[0]! });
  expect(assessRound(recorded, http, 1).verdict).toBe('STILL_FAILING');
});
it('never accepts an empty verification', async () => {
  await expect(new FixVerifier().verifyBundle(bundle, { runs: 0 })).rejects.toThrow(/positive/);
});
