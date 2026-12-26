import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { unpackRebugBundle } from '@rebug/protocol';
import {
  startBugBenchServer,
  type StartedBugBenchServer,
} from '../../../../examples/bugbench/server/index.js';
import { Minimizer, Replayer, launchReplayBrowser } from '../../src/index.js';
import { raceWithIncidentalEdge, checkoutCheckpoint } from './minimizer-fixtures.js';
import { buildBB03Fixture } from './bugbench-fixtures.js';

describe('@rebug/engine Minimizer E2E against BugBench (BB-01 & BB-03)', () => {
  let server: StartedBugBenchServer;
  let browser: Browser;
  const minimizer = new Minimizer();
  const replayer = new Replayer();

  beforeAll(async () => {
    const staticDir = resolve(process.cwd(), 'examples/bugbench/dist');
    server = await startBugBenchServer({ port: 0, staticDir, delayScale: 0.2 });
    const launched = await launchReplayBrowser({ headless: true });
    browser = launched.browser;
  }, 30_000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it('BB-01: identifies the exact 2 search actions AND proves req_iphone -> req_apple is a REQUIRED race edge while dropping incidental edges', async () => {
    const withExtra = raceWithIncidentalEdge(server.url);
    const res = await minimizer.minimizeBundle(withExtra, {
      browser,
      concurrency: 2,
      mode: 'mock',
    });

    expect(res.minimizedActionCount).toBe(2);
    expect(res.requiredRaceEdges).toBe(1);
    expect(res.minimizedBundle.causalGraph.responseOrderEdges).toHaveLength(1);
    expect(res.minimizedBundle.causalGraph.responseOrderEdges[0]).toMatchObject({
      beforeRequestId: 'req_iphone',
      afterRequestId: 'req_apple',
      isInversion: true,
      required: true,
    });

    // Verify exported .min.rebug archive unpacks & reproduces deterministically!
    const unpacked = await unpackRebugBundle(res.archiveBytes);
    expect(unpacked.manifest.minimization?.requiredRaceEdges).toBe(1);
    const replayCheck = await replayer.replayBundle(unpacked, { browser, mode: 'mock' });
    expect(replayCheck.status).toBe('REPRODUCED');
  }, 60_000);

  it('does not export a minimized bundle if the source no longer reproduces', async () => {
    await expect(
      minimizer.minimizeBundle(buildBB03Fixture(server.url), {
        browser,
        targetBaseUrl: server.url + '?mode=fixed',
      }),
    ).rejects.toThrow('baseline replay was NOT_REPRODUCED');
  });

  it('BB-03: restores the checkout checkpoint and reproduces with four actions', async () => {
    const bundle = await checkoutCheckpoint(server.url, browser);
    const res = await minimizer.minimizeBundle(bundle, { browser, concurrency: 4 });
    expect(res.originalActionCount).toBe(35);
    expect(res.minimizedBundle.snapshot.id).toBe('checkout');
    expect(res.minimizedBundle.actions.map((action) => action.id)).toEqual([
      'act_shipping',
      'act_coupon',
      'act_invoice',
      'act_checkout_btn',
    ]);
    for (let i = 0; i < 3; i++) {
      expect((await replayer.replayArchive(res.archiveBytes, { browser })).status).toBe(
        'REPRODUCED',
      );
    }
  }, 60_000);

  it('BB-03: without a checkpoint also needs the fifth action to open checkout', async () => {
    // 10 noise rounds * 3 = 30 noise clicks + 5 real actions = 35 actions total!
    const noisyBundle = buildBB03Fixture(server.url, 10);
    expect(noisyBundle.actions).toHaveLength(35);

    const res = await minimizer.minimizeBundle(noisyBundle, {
      browser,
      concurrency: 4,
      mode: 'mock',
    });

    // Exact minimal sequence for BB-03: open checkout tab -> select express -> select VIP99 -> check invoice -> click checkout = 5 actions!
    expect(res.originalActionCount).toBe(35);
    expect(res.minimizedActionCount).toBe(5);
    expect(res.reductionRatio).toBeGreaterThanOrEqual(0.85);

    // Confirm minimized archive still reproduces the exact TypeError!
    const replayCheck = await replayer.replayArchive(res.archiveBytes, { browser, mode: 'mock' });
    expect(replayCheck.status).toBe('REPRODUCED');
  }, 60_000);
});
