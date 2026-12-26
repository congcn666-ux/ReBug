import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { unpackRebugBundle, type OracleStatus, type RebugBundle } from '@rebug/protocol';
import { normalizeRequestUrl } from '../network/matcher.js';
import {
  computeStackFingerprint,
  type CapturedHttpResponse,
  type CapturedPageError,
} from '../oracle/index.js';
import { launchReplayBrowser } from '../replay/browser.js';
import { Replayer, type ReplayOptions, type ReplayResult } from '../replay/replayer.js';

export type VerificationVerdict = 'FIXED' | 'STILL_FAILING' | 'BROKEN_TEST';

export interface VerifyOptions extends Pick<
  ReplayOptions,
  | 'mode'
  | 'browser'
  | 'channel'
  | 'headless'
  | 'executablePath'
  | 'targetBaseUrl'
  | 'actionTimeoutMs'
  | 'domOracleTimeoutMs'
  | 'signal'
  | 'matcherOptions'
  | 'pluginOracleEvaluators'
  | 'onEvent'
> {
  runs?: number;
  outputDir?: string;
  onRound?: (round: VerificationRound) => void;
}

export interface VerificationRound {
  round: number;
  elapsedMs: number;
  status: OracleStatus;
  reason: string;
  verdict: VerificationVerdict;
  newPageErrors: CapturedPageError[];
  newHttp5xx: CapturedHttpResponse[];
  screenshotPath?: string;
}

export interface VerificationReport {
  bundleId: string;
  verdict: VerificationVerdict;
  requestedRuns: number;
  passedRuns: number;
  elapsedMs: number;
  rounds: VerificationRound[];
  originalScreenshotPath?: string;
  finalScreenshotPath?: string;
}

// Consume a baseline occurrence only once. Repeated errors beyond the recording are regressions.
function excess<T>(observed: T[], baseline: string[], key: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const k of baseline) counts.set(k, (counts.get(k) ?? 0) + 1);
  return observed.filter((item) => {
    const k = key(item);
    const n = counts.get(k) ?? 0;
    if (!n) return true;
    counts.set(k, n - 1);
    return false;
  });
}

export function assessRound(
  bundle: RebugBundle,
  result: ReplayResult,
  round: number,
): VerificationRound {
  const jsKey = (e: CapturedPageError) => JSON.stringify([e.message, e.fingerprint]);
  const httpKey = (r: CapturedHttpResponse) =>
    r.status + ':' + normalizeRequestUrl(r.url, new Set());
  const newPageErrors = excess(
    result.oracleResult.newPageErrors,
    bundle.diagnostics
      .filter((d) => d.kind === 'js-error' || d.kind === 'unhandled-rejection')
      .map((d) => jsKey({ message: d.message, fingerprint: computeStackFingerprint(d.stack) })),
    jsKey,
  );
  const newHttp5xx = excess(
    result.oracleResult.newHttp5xx,
    bundle.network
      .filter((n) => (n.responseStatus ?? 0) >= 500)
      .map((n) => httpKey({ url: n.url, status: n.responseStatus! })),
    httpKey,
  );
  const broken =
    result.status === 'INVALID' ||
    result.actionsExecuted !== result.actionsTotal ||
    result.barrierWarnings.length > 0;
  const failed =
    result.status === 'REPRODUCED' || newPageErrors.length > 0 || newHttp5xx.length > 0;
  return {
    round,
    status: result.status,
    elapsedMs: result.elapsedMs,
    screenshotPath: result.screenshotPath,
    reason: [
      result.reason,
      ...result.barrierWarnings,
      ...(newPageErrors.length ? ['New page errors'] : []),
      ...(newHttp5xx.length ? ['Unexpected HTTP 5xx'] : []),
    ].join('; '),
    verdict: broken ? 'BROKEN_TEST' : failed ? 'STILL_FAILING' : 'FIXED',
    newPageErrors,
    newHttp5xx,
  };
}

export class FixVerifier {
  async verifyArchive(bytes: Uint8Array, options: VerifyOptions = {}) {
    return this.verifyBundle(await unpackRebugBundle(bytes, { hydrateBlobs: true }), options);
  }

  async verifyBundle(
    bundle: RebugBundle,
    options: VerifyOptions = {},
  ): Promise<VerificationReport> {
    const { runs = 5, outputDir, onRound, ...replay } = options;
    if (!Number.isSafeInteger(runs) || runs < 1)
      throw new RangeError('runs must be a positive integer');
    const start = Date.now();
    const root = resolve(
      outputDir ?? join(process.env.REBUG_HOME || join(homedir(), '.rebug'), 'runs'),
    );
    await mkdir(root, { recursive: true });
    const directory = await mkdtemp(join(root, 'verify-'));
    const original = bundle.screenshots['failure.png'];
    const originalScreenshotPath = original ? join(directory, 'original.png') : undefined;
    if (original && originalScreenshotPath) await writeFile(originalScreenshotPath, original);

    const rounds: VerificationRound[] = [];
    const replayer = new Replayer();
    const browser = options.browser ?? (await launchReplayBrowser(options)).browser;
    try {
      for (let round = 1; round <= runs; round++) {
        const started = Date.now();
        let outcome: VerificationRound;
        try {
          replay.signal?.throwIfAborted();
          const result = await replayer.replayBundle(bundle, {
            ...replay,
            browser,
            screenshotPath: join(directory, 'round-' + round + '.png'),
          });
          replay.signal?.throwIfAborted();
          outcome = assessRound(bundle, result, round);
        } catch (error) {
          outcome = {
            round,
            elapsedMs: Date.now() - started,
            status: 'INVALID',
            reason: String(error),
            verdict: 'BROKEN_TEST',
            newPageErrors: [],
            newHttp5xx: [],
          };
        }
        rounds.push(outcome);
        onRound?.(outcome);
        if (replay.signal?.aborted || !browser.isConnected()) break;
      }
    } finally {
      if (!options.browser) await browser.close();
    }
    const passedRuns = rounds.filter((r) => r.verdict === 'FIXED').length;
    const broken = rounds.length !== runs || rounds.some((r) => r.verdict === 'BROKEN_TEST');
    return {
      bundleId: bundle.manifest.bundleId,
      elapsedMs: Date.now() - start,
      requestedRuns: runs,
      verdict: broken ? 'BROKEN_TEST' : passedRuns === runs ? 'FIXED' : 'STILL_FAILING',
      passedRuns,
      rounds,
      originalScreenshotPath,
      finalScreenshotPath: rounds.at(-1)?.screenshotPath,
    };
  }
}
