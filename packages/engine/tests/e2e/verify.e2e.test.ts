import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Browser } from 'playwright';
import { packRebugBundle } from '@rebug/protocol';
import {
  startBugBenchServer,
  type StartedBugBenchServer,
} from '../../../../examples/bugbench/server/index.js';
import { buildBB01Fixture, buildBB03Fixture } from './bugbench-fixtures.js';
import { FixVerifier, launchReplayBrowser } from '../../src/index.js';

let server: StartedBugBenchServer;
let browser: Browser;
let outputDir: string;
const verifier = new FixVerifier();
beforeAll(async () => {
  server = await startBugBenchServer({
    port: 0,
    staticDir: resolve('examples/bugbench/dist'),
    delayScale: 0.2,
  });
  browser = (await launchReplayBrowser()).browser;
  outputDir = await mkdtemp(join(tmpdir(), 'rebug-verify-'));
});
afterAll(async () => {
  await browser?.close();
  await server?.close();
  if (outputDir) await rm(outputDir, { recursive: true, force: true });
});

for (const make of [buildBB01Fixture, buildBB03Fixture]) {
  it(make.name + ' rejects buggy and requires five clean fixed runs', async () => {
    const bundle = make(server.url);
    const buggy = await verifier.verifyBundle(bundle, { browser, outputDir, runs: 2 });
    expect(buggy.verdict).toBe('STILL_FAILING');
    expect(buggy.rounds.map((r) => r.status)).toEqual(['REPRODUCED', 'REPRODUCED']);
    const image = await readFile(buggy.finalScreenshotPath!);
    bundle.screenshots['failure.png'] = image;
    const fixed = await verifier.verifyArchive(await packRebugBundle(bundle), {
      browser,
      outputDir,
      targetBaseUrl: server.url + '?mode=fixed',
    });
    expect(fixed.verdict, JSON.stringify(fixed.rounds)).toBe('FIXED');
    expect(fixed.passedRuns).toBe(5);
    expect(fixed.rounds).toHaveLength(5);
    expect(image.equals(await readFile(fixed.originalScreenshotPath!))).toBe(true);
    expect((await readFile(fixed.finalScreenshotPath!)).length).toBeGreaterThan(100);
  });
}
it('does not pass a broken workflow', async () => {
  const bundle = buildBB03Fixture(server.url);
  bundle.actions.at(-1)!.locator = undefined;
  const result = await verifier.verifyBundle(bundle, { browser, outputDir, runs: 1 });
  expect(result.verdict).toBe('BROKEN_TEST');
  expect(result.rounds[0]?.status).toBe('INVALID');
});
