import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { Browser, Request as PwRequest } from 'playwright';
import {
  unpackRebugBundle,
  type ActionEvent,
  type BugOracle,
  type CausalGraph,
  type EnvironmentSnapshot,
  type NetworkRecord,
  type OracleStatus,
  type RebugBundle,
} from '@rebug/protocol';
import {
  BarrierCoordinator,
  type BarrierTraceEvent,
  type FulfillPayload,
  type ReplayMode,
} from '../network/barrier.js';
import { RequestMatcher, type RequestMatcherOptions } from '../network/matcher.js';
import {
  normalizeActions,
  remapCausalGraphForNormalizedActions,
  type NormalizedAction,
} from '../normalizer/index.js';
import {
  OracleSignalCollector,
  evaluateBugOracle,
  type CustomOracleEvaluator,
  type OracleEvaluationResult,
} from '../oracle/index.js';
import {
  launchReplayBrowser,
  type BrowserChannelPreference,
} from './browser.js';
import {
  executeNormalizedAction,
  type LocatorStrategy,
} from './locator-resolver.js';
import {
  createReplayContext,
  type ReplaySandboxOptions,
} from './sandbox.js';

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

export type ReplayStreamEvent =
  | { type: 'replay-started'; bundleId: string; mode: ReplayMode; actionCount: number; targetUrl: string; timestampMs: number }
  | { type: 'action-start'; index: number; total: number; action: NormalizedAction; timestampMs: number }
  | { type: 'action-done'; index: number; total: number; actionId: string; strategy?: LocatorStrategy; timestampMs: number }
  | { type: 'action-error'; index: number; actionId: string; error: string; timestampMs: number }
  | { type: 'barrier'; event: BarrierTraceEvent; timestampMs: number }
  | { type: 'replay-finished'; status: OracleStatus; reason: string; elapsedMs: number; timestampMs: number };

export interface ReplayOptions extends ReplaySandboxOptions {
  mode?: ReplayMode;
  headless?: boolean;
  slowMo?: number;
  /** Optional recorded action timing for interactive Studio playback. */
  playbackRate?: 0.5 | 1 | 2;
  channel?: BrowserChannelPreference;
  executablePath?: string;
  /** Reuse an already launched Browser instance (for PlaywrightWorkerPool concurrency) */
  browser?: Browser;
  /** Override per-element locator timeouts (set low like 1500ms during ddmin fast-fail) */
  probeTimeoutMs?: number;
  actionTimeoutMs?: number;
  domOracleTimeoutMs?: number;
  /** Settle pause after final action + network delivery before evaluating DOM/JS oracles (ms). Default: 120 */
  settleAfterActionsMs?: number;
  /** Barrier post-predecessor render pause (ms). Default: 50 */
  postPredecessorDelayMs?: number;
  /** Max deadlock guard wait (ms). Default: 8000 */
  maxBarrierWaitMs?: number;
  /** Request matcher options / plugin overrides */
  matcherOptions?: RequestMatcherOptions;
  /** Custom oracle plugin evaluators */
  pluginOracleEvaluators?: CustomOracleEvaluator[];
  /** Save screenshot PNG to this path (or capture in-memory if captureScreenshot is true) */
  screenshotPath?: string;
  captureScreenshot?: boolean;
  /** Save Playwright trace.zip to this path */
  tracePath?: string;
  /** Cancellation signal for Early Cancellation in parallel ddmin */
  signal?: AbortSignal;
  /** Optional overrides used by Minimizer to probe reduced subsets */
  overrideSnapshot?: EnvironmentSnapshot;
  overrideActions?: ActionEvent[];
  overrideNetwork?: NetworkRecord[];
  overrideCausalGraph?: CausalGraph;
  overrideOracle?: BugOracle;
  /** Real-time observer callback */
  onEvent?: (event: ReplayStreamEvent) => void;
}

export interface ReplayResult {
  status: OracleStatus;
  reason: string;
  matchedEvidence?: string;
  oracleResult: OracleEvaluationResult;
  elapsedMs: number;
  actionsExecuted: number;
  actionsTotal: number;
  matchedStrategies: Record<string, LocatorStrategy>;
  deliveryOrder: string[];
  barrierWarnings: string[];
  screenshotBytes?: Uint8Array;
  screenshotPath?: string;
  tracePath?: string;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Deterministic Playwright Replayer combining Action Normalization, Sandbox Restoration,
 * Request Matching, Action-Network Barrier Scheduling (Mock / Live-Proxy), and 3-state Bug Oracles.
 */
export class Replayer {
  async replayArchive(archiveBytes: Uint8Array, options: ReplayOptions = {}): Promise<ReplayResult> {
    const bundle = await unpackRebugBundle(archiveBytes, { hydrateBlobs: true });
    return this.replayBundle(bundle, options);
  }

  async replayBundle(bundle: RebugBundle, options: ReplayOptions = {}): Promise<ReplayResult> {
    const startTime = Date.now();
    const mode: ReplayMode = options.mode ?? 'mock';
    const snapshot = options.overrideSnapshot ?? bundle.snapshot;
    const rawActions = options.overrideActions ?? bundle.actions;
    const network = options.overrideNetwork ?? bundle.network;
    const rawGraph = options.overrideCausalGraph ?? bundle.causalGraph;
    const oracle = options.overrideOracle ?? bundle.oracle;

    const normalizedActions = normalizeActions(rawActions, network);
    const causalGraph = remapCausalGraphForNormalizedActions(rawGraph, normalizedActions);

    const emit = (evt: DistributiveOmit<ReplayStreamEvent, 'timestampMs'>) => {
      options.onEvent?.({ ...evt, timestampMs: Date.now() } as ReplayStreamEvent);
    };

    let ownBrowser: Browser | null = null;
    let browser: Browser;
    if (options.browser) {
      browser = options.browser;
    } else {
      const launched = await launchReplayBrowser({
        headless: options.headless ?? true,
        slowMo: options.slowMo,
        channel: options.channel ?? 'auto',
        executablePath: options.executablePath,
      });
      ownBrowser = launched.browser;
      browser = launched.browser;
    }

    const matcher = new RequestMatcher(network, options.matcherOptions);
    const barrier = new BarrierCoordinator(network, causalGraph, {
      mode,
      postPredecessorDelayMs: options.postPredecessorDelayMs ?? 50,
      maxWaitMs: options.maxBarrierWaitMs ?? 8000,
      onEvent: (bEvt) => emit({ type: 'barrier', event: bEvt }),
    });
    const collector = new OracleSignalCollector();
    const matchedStrategies: Record<string, LocatorStrategy> = {};
    const requestToRecordId = new Map<PwRequest, string>();

    const onAbortSignal = () => {
      barrier.releaseAll();
    };
    options.signal?.addEventListener('abort', onAbortSignal, { once: true });

    let context;
    let traceStarted = false;
    let actionsExecuted = 0;
    let completedAllActions = false;
    let failureError: string | undefined;
    let screenshotBytes: Uint8Array | undefined;

    try {
      const created = await createReplayContext(browser, snapshot, {
        targetBaseUrl: options.targetBaseUrl,
        deterministicClock: options.deterministicClock,
        deterministicRandomSeed: options.deterministicRandomSeed,
      });
      context = created.context;

      if (options.tracePath) {
        await context.tracing.start({ screenshots: true, snapshots: true });
        traceStarted = true;
      }

      const page = await context.newPage();
      collector.attach(page);

      page.on('requestfailed', (req) => {
        const recId = requestToRecordId.get(req);
        if (recId) barrier.markAborted(recId);
      });

      await page.route('**/*', async (route) => {
        const req = route.request();
        const rt = req.resourceType();
        if (rt !== 'fetch' && rt !== 'xhr') {
          await route.continue();
          return;
        }

        const matched = matcher.match({
          method: req.method(),
          url: req.url(),
          headers: req.headers(),
          body: req.postData(),
        });

        if (!matched) {
          await route.continue();
          return;
        }

        requestToRecordId.set(req, matched.id);

        try {
          await barrier.handleInterceptedRequest(
            matched,
            async (payload: FulfillPayload) => {
              if (options.signal?.aborted) {
                await route.abort('aborted').catch(() => {});
                return;
              }
              if (payload.errorText && matched.responseStatus === undefined) {
                await route.abort('failed').catch(() => {});
                return;
              }
              // The page response listener counts delivered responses exactly once.
              await route
                .fulfill({
                  status: payload.status,
                  headers: payload.headers,
                  body: payload.body,
                })
                .catch(() => {});
            },
            mode === 'live'
              ? async () => {
                  const resp = await route.fetch();
                  const body = await resp.text();
                  return {
                    status: resp.status(),
                    headers: resp.headers(),
                    body,
                  };
                }
              : undefined,
          );
        } catch {
          failureError ??= 'Failed to deliver intercepted request ' + matched.id;
          await route.abort('failed').catch(() => {});
        }
      });

      emit({
        type: 'replay-started',
        bundleId: bundle.manifest.bundleId,
        mode,
        actionCount: normalizedActions.length,
        targetUrl: created.initialUrl,
      });

      // Navigate to the initial checkpoint URL
      await page.goto(created.initialUrl, { waitUntil: 'domcontentloaded', timeout: 15_000 });
      await sleep(80);

      // Execute each semantic action coordinated with network barriers
      for (let i = 0; i < normalizedActions.length; i++) {
        if (options.playbackRate && i > 0 && !options.signal?.aborted) {
          const gap = normalizedActions[i]!.perfTime - normalizedActions[i-1]!.perfTime;
          if (gap > 0) {
            await wait(gap / options.playbackRate, undefined, {signal:options.signal}).catch(error => {
              if (!options.signal?.aborted) throw error;
            });
          }
        }
        if (options.signal?.aborted) {
          failureError = 'Replay cancelled via AbortSignal';
          break;
        }
        const action = normalizedActions[i]!;
        emit({ type: 'action-start', index: i, total: normalizedActions.length, action });

        try {
          await barrier.waitForResponsesBeforeAction(action.id);
          const execRes = await executeNormalizedAction(page, action, {
            targetBaseUrl: options.targetBaseUrl,
            probeTimeoutMs: options.probeTimeoutMs,
            finalTimeoutMs: options.actionTimeoutMs ?? 5000,
          });
          if (execRes.strategy) {
            matchedStrategies[action.id] = execRes.strategy;
          }
          actionsExecuted += 1;
          await barrier.waitForActionTriggeredRequestsInFlight(action.id);
          emit({
            type: 'action-done',
            index: i,
            total: normalizedActions.length,
            actionId: action.id,
            strategy: execRes.strategy,
          });
        } catch (err) {
          failureError = err instanceof Error ? err.message : String(err);
          emit({ type: 'action-error', index: i, actionId: action.id, error: failureError });
          break;
        }
      }

      if (!failureError && !options.signal?.aborted) {
        completedAllActions = true;
      }

      // Wait for all intercepted in-flight requests to finish delivering their responses
      if (!options.signal?.aborted) {
        await barrier.waitForAllInFlightToSettle(options.maxBarrierWaitMs ?? 8000);
        await sleep(options.settleAfterActionsMs ?? 120);
      }

      const oracleResult = await evaluateBugOracle(
        page,
        oracle,
        collector,
        { completedAllActions: completedAllActions && !failureError, failureError },
        {
          domTimeoutMs: options.domOracleTimeoutMs ?? 2000,
          pluginEvaluators: options.pluginOracleEvaluators,
        },
      );

      if ((options.screenshotPath || options.captureScreenshot) && !options.signal?.aborted) {
        try {
          const buf = await page.screenshot({ fullPage: false, type: 'png' });
          screenshotBytes = new Uint8Array(buf);
          if (options.screenshotPath) {
            await mkdir(dirname(options.screenshotPath), { recursive: true });
            await writeFile(options.screenshotPath, screenshotBytes);
          }
        } catch {
          // Ignore screenshot failure if page crashed
        }
      }

      if (traceStarted && options.tracePath) {
        await mkdir(dirname(options.tracePath), { recursive: true });
        await context.tracing.stop({ path: options.tracePath });
        traceStarted = false;
      }

      const elapsedMs = Date.now() - startTime;
      emit({
        type: 'replay-finished',
        status: oracleResult.status,
        reason: oracleResult.reason,
        elapsedMs,
      });

      return {
        status: oracleResult.status,
        reason: oracleResult.reason,
        matchedEvidence: oracleResult.matchedEvidence,
        oracleResult,
        elapsedMs,
        actionsExecuted,
        actionsTotal: normalizedActions.length,
        matchedStrategies,
        deliveryOrder: barrier.getDeliveryOrder(),
        barrierWarnings: barrier.getWarnings(),
        ...(screenshotBytes ? { screenshotBytes } : {}),
        ...(options.screenshotPath && screenshotBytes ? { screenshotPath: options.screenshotPath } : {}),
        ...(options.tracePath ? { tracePath: options.tracePath } : {}),
      };
    } finally {
      options.signal?.removeEventListener('abort', onAbortSignal);
      barrier.releaseAll();
      collector.detach();
      if (traceStarted && context) {
        await context.tracing.stop().catch(() => {});
      }
      if (context) {
        await context.close().catch(() => {});
      }
      if (ownBrowser) {
        await ownBrowser.close().catch(() => {});
      }
    }
  }
}
