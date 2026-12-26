import type { Browser } from 'playwright';
import {
  packRebugBundle,
  unpackRebugBundle,
  type ActionEvent,
  type RebugBundle,
} from '@rebug/protocol';
import {
  normalizeActions,
  remapCausalGraphForNormalizedActions,
} from '../normalizer/index.js';
import type { ReplayMode } from '../network/barrier.js';
import type { RequestMatcherOptions } from '../network/matcher.js';
import type { CustomOracleEvaluator } from '../oracle/index.js';
import type { BrowserChannelPreference } from '../replay/browser.js';
import { Replayer } from '../replay/replayer.js';
import {
  runStage1CheckpointPruning,
  runStage2ActionDdmin,
  sliceNetworkAndGraphForActions,
  type CandidateSlice,
  type MinimizationProgressEvent,
} from './ddmin.js';
import { PlaywrightWorkerPool } from './pool.js';
import { runStage3EdgeRelaxation } from './relax.js';

export interface MinimizeOptions {
  targetBaseUrl?: string;
  mode?: ReplayMode;
  concurrency?: number;
  maxProbes?: number;
  maxTimeMs?: number;
  /** Fast-fail element locator timeout during ddmin probes (ms). Default: 1500 */
  probeActionTimeoutMs?: number;
  browser?: Browser;
  headless?: boolean;
  channel?: BrowserChannelPreference;
  executablePath?: string;
  matcherOptions?: RequestMatcherOptions;
  pluginOracleEvaluators?: CustomOracleEvaluator[];
  signal?: AbortSignal;
  onProgress?: (event: MinimizationProgressEvent) => void;
}

export interface MinimizeResult {
  minimizedBundle: RebugBundle;
  archiveBytes: Uint8Array;
  originalActionCount: number;
  minimizedActionCount: number;
  originalNetworkCount: number;
  minimizedNetworkCount: number;
  originalRaceEdges: number;
  requiredRaceEdges: number;
  reductionRatio: number;
  probesUsed: number;
  cacheHits: number;
  elapsedMs: number;
  budgetExhausted: boolean;
  cancelled: boolean;
}

/**
 * Hierarchical Dependency-Aware Delta Debugging Minimizer.
 * Pipeline:
 *   Baseline Verify -> Stage 1 (Checkpoint Pruning) -> Stage 2 (Causal-Bound Parallel ddmin)
 *   -> Stage 3 (Network Partial-Order Edge Relaxation) -> Export .min.rebug
 */
export class Minimizer {
  private readonly replayer = new Replayer();

  async minimizeArchive(
    archiveBytes: Uint8Array,
    options: MinimizeOptions = {},
  ): Promise<MinimizeResult> {
    const bundle = await unpackRebugBundle(archiveBytes, { hydrateBlobs: true });
    return this.minimizeBundle(bundle, options);
  }

  async minimizeBundle(
    bundle: RebugBundle,
    options: MinimizeOptions = {},
  ): Promise<MinimizeResult> {
    const startTime = Date.now();
    const mode: ReplayMode = options.mode ?? 'mock';
    const probeActionTimeoutMs = options.probeActionTimeoutMs ?? 1500;

    const normalizedActions = normalizeActions(bundle.actions, bundle.network);
    const remappedGraph = remapCausalGraphForNormalizedActions(
      bundle.causalGraph,
      normalizedActions,
    );

    const workerPool = new PlaywrightWorkerPool({
      concurrency: options.concurrency ?? 4,
      maxProbes: options.maxProbes,
      maxTimeMs: options.maxTimeMs ?? 180_000,
      signal: options.signal,
      browser: options.browser,
      headless: options.headless ?? true,
      channel: options.channel ?? 'auto',
      executablePath: options.executablePath,
    });

    try {
      const browser = await workerPool.getBrowser();

      const evaluateSlice = async (slice: CandidateSlice, signal: AbortSignal) => {
        const res = await this.replayer.replayBundle(bundle, {
          browser,
          mode,
          targetBaseUrl: options.targetBaseUrl,
          probeTimeoutMs: 250,
          actionTimeoutMs: probeActionTimeoutMs,
          domOracleTimeoutMs: 1200,
          settleAfterActionsMs: 100,
          postPredecessorDelayMs: 35,
          maxBarrierWaitMs: 3000,
          matcherOptions: options.matcherOptions,
          pluginOracleEvaluators: options.pluginOracleEvaluators,
          signal,
          overrideSnapshot: slice.snapshot,
          overrideActions: slice.actions,
          overrideNetwork: slice.network,
          overrideCausalGraph: slice.causalGraph,
        });
        return res.status;
      };

      const baseline = await workerPool.pool.evaluateOne(
        {
          snapshot: bundle.snapshot,
          actions: normalizedActions,
          network: bundle.network,
          causalGraph: remappedGraph,
        },
        'baseline',
        evaluateSlice,
      );
      if (baseline !== 'REPRODUCED') {
        throw new Error(`Cannot minimize: baseline replay was ${baseline ?? 'skipped'}`);
      }

      // Stage 1: Checkpoint prefix pruning
      const stage1 = await runStage1CheckpointPruning(
        bundle.snapshot,
        bundle.checkpoints,
        normalizedActions,
        bundle.network,
        remappedGraph,
        workerPool.pool,
        evaluateSlice,
        options.onProgress,
      );

      // Stage 2: Causal-bound parallel action ddmin
      const minimalActions = await runStage2ActionDdmin(
        stage1.snapshot,
        stage1.actions,
        bundle.network,
        remappedGraph,
        workerPool.pool,
        evaluateSlice,
        options.onProgress,
      );

      const sliced = sliceNetworkAndGraphForActions(
        stage1.snapshot,
        minimalActions,
        bundle.network,
        remappedGraph,
      );

      // Stage 3: Network partial-order edge relaxation
      const relaxedGraph = await runStage3EdgeRelaxation(
        stage1.snapshot,
        minimalActions,
        sliced.network,
        sliced.causalGraph,
        workerPool.pool,
        evaluateSlice,
        options.onProgress,
      );

      const elapsedMs = Date.now() - startTime;
      const stats = workerPool.pool.getStats();

      // Strip NormalizedAction extra keys cleanly back to ActionEvent schema
      const cleanActions: ActionEvent[] = minimalActions.map((a) => ({
        id: a.id,
        seq: a.seq,
        perfTime: a.perfTime,
        wallTime: a.wallTime,
        type: a.type,
        url: a.url,
        ...(a.locator ? { locator: a.locator } : {}),
        ...(a.value !== undefined ? { value: a.value } : {}),
        ...(a.modifiers ? { modifiers: a.modifiers } : {}),
        ...(a.scrollPos ? { scrollPos: a.scrollPos } : {}),
        ...(a.checkpointId ? { checkpointId: a.checkpointId } : {}),
        ...(a.isSyntheticGroup ? { isSyntheticGroup: true } : {}),
      }));

      const requiredRaceEdges = relaxedGraph.responseOrderEdges.filter((e) => e.required).length;
      const originalActionCount = normalizedActions.length;
      const minimizedActionCount = cleanActions.length;
      const reductionRatio =
        originalActionCount > 0
          ? Number(((originalActionCount - minimizedActionCount) / originalActionCount).toFixed(4))
          : 0;

      const minimizedBundle: RebugBundle = {
        ...bundle,
        manifest: {
          ...bundle.manifest,
          capturedBy: 'minimizer',
          actionCount: minimizedActionCount,
          networkCount: sliced.network.length,
          inversionCount: relaxedGraph.responseOrderEdges.filter((e) => e.isInversion).length,
          minimization: {
            originalActionCount,
            minimizedActionCount,
            originalNetworkCount: bundle.network.length,
            minimizedNetworkCount: sliced.network.length,
            requiredRaceEdges,
            probesUsed: stats.probesUsed,
            elapsedMs,
            minimizedAt: new Date().toISOString(),
          },
        },
        snapshot: stage1.snapshot,
        checkpoints: [stage1.snapshot],
        actions: cleanActions,
        network: sliced.network,
        causalGraph: relaxedGraph,
      };

      const archiveBytes = await packRebugBundle(minimizedBundle);

      return {
        minimizedBundle,
        archiveBytes,
        originalActionCount,
        minimizedActionCount,
        originalNetworkCount: bundle.network.length,
        minimizedNetworkCount: sliced.network.length,
        originalRaceEdges: remappedGraph.responseOrderEdges.length,
        requiredRaceEdges,
        reductionRatio,
        probesUsed: stats.probesUsed,
        cacheHits: stats.cacheHits,
        elapsedMs,
        budgetExhausted: stats.budgetExhausted,
        cancelled: workerPool.pool.isCancelled(),
      };
    } finally {
      await workerPool.dispose();
    }
  }
}
