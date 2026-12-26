import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { checkSpecs } from './specs.js';
import { measureCapture } from './capture.js';
import { cliDependencies, windowsInstallers } from './distribution.js';
import { Minimizer, Replayer, launchReplayBrowser } from '@rebug/engine';
import { packRebugBundle, unpackRebugBundle } from '@rebug/protocol';
import { startBugBenchServer } from '../../examples/bugbench/server/index.js';
import {
  buildBB01Fixture,
  buildBB02Fixture,
  buildBB03Fixture,
  buildBB04Fixture,
  buildBB05SanitizedFixture,
  buildBB05RawFixture,
  buildBB06Fixture,
} from '../../packages/engine/tests/e2e/bugbench-fixtures.js';
import {
  raceWithIncidentalEdge,
  checkoutCheckpoint,
} from '../../packages/engine/tests/e2e/minimizer-fixtures.js';

const root = new URL('./', import.meta.url);
const out = new URL('results/', root);
await mkdir(out, { recursive: true });
let apiCalls = 0;
const serverConfig = {
  port: 0,
  staticDir: fileURLToPath(new URL('../../examples/bugbench/dist', root)),
  delayScale: 0.2,
};
const server = await startBugBenchServer({ ...serverConfig, onApiRequest: () => apiCalls++ });
const { browser, channelUsed } = await launchReplayBrowser({ headless: true }).catch(
  async (error) => {
    await server.close();
    throw error;
  },
);
const url = server.url;
const replay = new Replayer();
const gates: Record<string, boolean> = {};
const data: Record<string, unknown> = { browser: channelUsed, version: browser.version(), gates };
const record = async (key: string, result: unknown, passed: boolean) => {
  gates[key] = passed;
  data[key] = result;
  console.log(key, passed ? 'PASS' : 'FAIL', JSON.stringify(result));
  await writeFile(new URL('benchmark.json', out), JSON.stringify(data, null, 2) + '\n');
};
const fixtures = [
  buildBB01Fixture,
  buildBB02Fixture,
  buildBB03Fixture,
  buildBB04Fixture,
  buildBB05SanitizedFixture,
  buildBB06Fixture,
].map((make) => make(url));
try {
  const cli = cliDependencies();
  await record('cli', cli, cli.native.length === 0);
  if (process.platform === 'win32') {
    const sizes = windowsInstallers();
    await record(
      'installers',
      sizes,
      Object.values(sizes).every((bytes) => bytes > 0 && bytes < 15e6),
    );
  }
  const capture = await measureCapture(browser, url);
  await record(
    'capture',
    capture,
    capture.cpuDelta < 2 && capture.maxHeapDelta < 50e6 && capture.maxRssDelta < 50e6,
  );
  const sensitive = buildBB05RawFixture(url)
    .actions.slice(0, 3)
    .map((a) => a.value!);
  const archive = await packRebugBundle(fixtures[4]!);
  const decoded = await unpackRebugBundle(archive, { hydrateBlobs: true });
  const leaks = sensitive.filter(
    (raw) => JSON.stringify(decoded).includes(raw) || Buffer.from(archive).includes(raw),
  ).length;
  const alias = decoded.actions[0]?.value;
  const consistent = Boolean(
    alias &&
    decoded.network[0]?.requestBody?.includes(alias) &&
    decoded.network[0]?.responseBody?.includes(alias),
  );
  await record(
    'privacy',
    { checked: sensitive.length, leaks, consistent },
    leaks === 0 && consistent,
  );
  fixtures[4] = decoded;
  for (const [i, bundle] of fixtures.entries()) {
    for (const mode of ['mock', 'live'] as const) {
      const started = Date.now();
      const counts = { REPRODUCED: 0, NOT_REPRODUCED: 0, INVALID: 0 };
      const runs = 20;
      const beforeCalls = apiCalls;
      let incorrectTraffic = 0;
      for (let n = 0; n < runs; n++) {
        const before = apiCalls;
        const result = await replay.replayBundle(bundle, { browser, mode });
        counts[result.status]++;
        const expected = mode === 'mock' ? 0 : bundle.network.length;
        if (apiCalls - before !== expected) incorrectTraffic++;
      }
      const rate = counts.REPRODUCED / runs;
      const fixed = await replay.replayBundle(bundle, {
        browser,
        mode,
        targetBaseUrl: url + '?mode=fixed',
      });
      const threshold = i === 4 ? 1 : mode === 'mock' ? 0.95 : 0.9;
      await record(
        'BB-0' + (i + 1) + '-' + mode,
        {
          ...counts,
          rate,
          threshold,
          fixed: fixed.status,
          elapsedMs: Date.now() - started,
          apiCalls: apiCalls - beforeCalls,
          incorrectTraffic,
        },
        rate >= threshold &&
          fixed.status === 'NOT_REPRODUCED' &&
          incorrectTraffic === 0 &&
          (mode !== 'mock' || apiCalls === beforeCalls),
      );
    }
  }
  for (const [id, bundle] of [
    ['BB-01', raceWithIncidentalEdge(url)],
    ['BB-03', await checkoutCheckpoint(url, browser)],
  ] as const) {
    const res = await new Minimizer().minimizeBundle(bundle, { browser, concurrency: 3 });
    const {
      originalActionCount: before,
      minimizedActionCount: after,
      reductionRatio,
      elapsedMs,
      requiredRaceEdges,
    } = res;
    const edges = res.minimizedBundle.causalGraph.responseOrderEdges;
    const check = await replay.replayArchive(res.archiveBytes, { browser });
    const ok =
      id === 'BB-01'
        ? after === 2 &&
          requiredRaceEdges === 1 &&
          edges.length === 1 &&
          edges[0]?.beforeRequestId === 'req_iphone' &&
          edges[0]?.afterRequestId === 'req_apple' &&
          edges[0].required === true
        : before === 35 &&
          after <= 4 &&
          reductionRatio >= 0.85 &&
          res.minimizedBundle.snapshot.id === 'checkout';
    await record(
      id + '-minimize',
      { before, after, reductionRatio, elapsedMs, requiredRaceEdges, replay: check.status },
      ok && check.status === 'REPRODUCED',
    );
  }
  // Generated specs run concurrently. A separate origin makes any Mock fallthrough observable.
  let mockApiCalls = 0;
  const mock = await startBugBenchServer({ ...serverConfig, onApiRequest: () => mockApiCalls++ });
  try {
    const before = apiCalls;
    const specs = await checkSpecs(fixtures, url, mock.url, channelUsed);
    const liveApiCalls = apiCalls - before;
    const minimumLiveCalls = fixtures.reduce((sum, bundle) => sum + bundle.network.length, 0);
    await record(
      'specs',
      { ...specs, mockApiCalls, liveApiCalls },
      specs.pairs === 12 && specs.rate >= 0.95 && !mockApiCalls && liveApiCalls >= minimumLiveCalls,
    );
  } finally {
    await mock.close();
  }
  if (!Object.values(gates).every(Boolean)) process.exitCode = 1;
} finally {
  await browser.close();
  await server.close();
}
