import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { startBugBenchServer, type StartedBugBenchServer } from '../../../../examples/bugbench/server/index.js';
import { Replayer, launchReplayBrowser } from '../../src/index.js';
import {
  buildBB01Fixture,
  buildBB02Fixture,
  buildBB03Fixture,
  buildBB04Fixture,
  buildBB05SanitizedFixture,
  buildBB06Fixture,
} from './bugbench-fixtures.js';

describe('@rebug/engine E2E Replayer against BugBench (BB-01 ~ BB-06)', () => {
  let server: StartedBugBenchServer;
  let browser: Browser;
  const replayer = new Replayer();

  beforeAll(async () => {
    const staticDir = resolve(process.cwd(), 'examples/bugbench/dist');
    server = await startBugBenchServer({ port: 0, staticDir, delayScale: 0.25 });
    const launched = await launchReplayBrowser({ headless: true });
    browser = launched.browser;
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it('BB-01: reproduces search autocomplete race in Mock AND Live-Proxy modes, and passes in fixed mode', async () => {
    const bundle = buildBB01Fixture(server.url);

    // Mock mode: 3 consecutive deterministic runs
    for (let i = 0; i < 3; i++) {
      const res = await replayer.replayBundle(bundle, { browser, mode: 'mock' });
      expect(res.status).toBe('REPRODUCED');
      expect(res.deliveryOrder).toEqual(['req_iphone', 'req_apple']);
    }

    // Live-Proxy mode against real BugBench backend
    const liveRes = await replayer.replayBundle(bundle, { browser, mode: 'live' });
    expect(liveRes.status).toBe('REPRODUCED');
    expect(liveRes.deliveryOrder).toEqual(['req_iphone', 'req_apple']);

    // Fixed mode via targetBaseUrl ?mode=fixed override -> NOT_REPRODUCED!
    const fixedRes = await replayer.replayBundle(bundle, {
      browser,
      mode: 'mock',
      targetBaseUrl: `${server.url}?mode=fixed`,
    });
    expect(fixedRes.status).toBe('NOT_REPRODUCED');
  }, 30_000);

  it('BB-02: reproduces product detail quick-switch stale overwrite in Mock and Live-Proxy modes', async () => {
    const bundle = buildBB02Fixture(server.url);

    const mockRes = await replayer.replayBundle(bundle, { browser, mode: 'mock' });
    expect(mockRes.status).toBe('REPRODUCED');
    expect(mockRes.deliveryOrder).toEqual(['req_prod_b', 'req_prod_a']);

    const liveRes = await replayer.replayBundle(bundle, { browser, mode: 'live' });
    expect(liveRes.status).toBe('REPRODUCED');

    const fixedRes = await replayer.replayBundle(bundle, {
      browser,
      mode: 'mock',
      targetBaseUrl: `${server.url}?mode=fixed`,
    });
    expect(fixedRes.status).toBe('NOT_REPRODUCED');
  }, 30_000);

  it('BB-03: reproduces deep multi-step form TypeError crash and verifies fix', async () => {
    const bundle = buildBB03Fixture(server.url, 2);

    const buggyRes = await replayer.replayBundle(bundle, { browser, mode: 'mock' });
    expect(buggyRes.status).toBe('REPRODUCED');

    const fixedRes = await replayer.replayBundle(bundle, {
      browser,
      mode: 'mock',
      targetBaseUrl: `${server.url}?mode=fixed`,
    });
    expect(fixedRes.status).toBe('NOT_REPRODUCED');
  }, 30_000);

  it('BB-04: reproduces dirty localStorage snapshot crash and verifies schema migration fix', async () => {
    const bundle = buildBB04Fixture(server.url);

    const buggyRes = await replayer.replayBundle(bundle, { browser, mode: 'mock' });
    expect(buggyRes.status).toBe('REPRODUCED');

    const fixedRes = await replayer.replayBundle(bundle, {
      browser,
      mode: 'mock',
      targetBaseUrl: `${server.url}?mode=fixed`,
    });
    expect(fixedRes.status).toBe('NOT_REPRODUCED');
  }, 30_000);

  it('BB-05: reproduces privacy-sensitive order bug AFTER full consistency-preserving sanitization', async () => {
    const sanitizedBundle = buildBB05SanitizedFixture(server.url);
    expect(JSON.stringify(sanitizedBundle)).not.toContain('13912345678');

    const buggyRes = await replayer.replayBundle(sanitizedBundle, { browser, mode: 'mock' });
    expect(buggyRes.status).toBe('REPRODUCED');

    const fixedRes = await replayer.replayBundle(sanitizedBundle, {
      browser,
      mode: 'mock',
      targetBaseUrl: `${server.url}?mode=fixed`,
    });
    expect(fixedRes.status).toBe('NOT_REPRODUCED');
  }, 30_000);

  it('BB-06: reproduces rapid double-submit race and verifies idempotent lock fix', async () => {
    const bundle = buildBB06Fixture(server.url);

    const buggyRes = await replayer.replayBundle(bundle, { browser, mode: 'mock' });
    expect(buggyRes.status).toBe('REPRODUCED');
    expect(buggyRes.deliveryOrder).toEqual(['req_sub_2', 'req_sub_1']);

    const fixedRes = await replayer.replayBundle(bundle, {
      browser,
      mode: 'mock',
      targetBaseUrl: `${server.url}?mode=fixed`,
      maxBarrierWaitMs: 1200,
    });
    expect(fixedRes.status).toBe('NOT_REPRODUCED');
  }, 30_000);
});
