import {
  filterCausalGraph,
  type CausalGraph,
  type EnvironmentSnapshot,
  type NetworkRecord,
  type OracleStatus,
} from '@rebug/protocol';
import type { NormalizedAction } from '../normalizer/index.js';
import type { ProbePool } from './pool.js';

export interface MinimizationProgressEvent {
  stage: 'stage1-checkpoint' | 'stage2-ddmin' | 'stage3-relax';
  round: number;
  currentActionCount: number;
  bestActionCount: number;
  currentEdgeCount: number;
  probesUsed: number;
  cacheHits: number;
  elapsedMs: number;
  note?: string;
}

export interface CandidateSlice {
  snapshot: EnvironmentSnapshot;
  actions: NormalizedAction[];
  network: NetworkRecord[];
  causalGraph: CausalGraph;
}

export type CandidateEvaluator = (
  slice: CandidateSlice,
  signal: AbortSignal,
) => Promise<OracleStatus>;

export function splitIntoChunks<T>(items: readonly T[], n: number): T[][] {
  const chunks: T[][] = [];
  const total = items.length;
  const k = Math.max(1, Math.min(n, total));
  let offset = 0;
  for (let i = 0; i < k; i++) {
    const size = Math.floor((total - offset) / (k - i));
    chunks.push(items.slice(offset, offset + size));
    offset += size;
  }
  return chunks.filter((c) => c.length > 0);
}

/**
 * Computes the causally consistent NetworkRecord[] and CausalGraph for a subset of actions.
 * Keeps:
 * 1. Requests triggered by retained actions (`actionTriggers`)
 * 2. Unattributed requests (e.g., initial page-load fetches not triggered by any specific user action)
 *    whose `startSeq` falls at or after `snapshot.baseSeq`.
 */
export function sliceNetworkAndGraphForActions(
  snapshot: EnvironmentSnapshot,
  retainedActions: readonly NormalizedAction[],
  allNetwork: readonly NetworkRecord[],
  baseGraph: CausalGraph,
): { network: NetworkRecord[]; causalGraph: CausalGraph } {
  const retainedActionIds = new Set(retainedActions.map((a) => a.id));

  const attributedRequestIds = new Set<string>();
  const keptRequestIds = new Set<string>();

  for (const edge of baseGraph.actionTriggers) {
    attributedRequestIds.add(edge.requestId);
    if (retainedActionIds.has(edge.actionId)) {
      keptRequestIds.add(edge.requestId);
    }
  }

  // Retain unattributed mount/page-load requests occurring after the chosen checkpoint snapshot
  for (const req of allNetwork) {
    if (!attributedRequestIds.has(req.id) && req.startSeq >= snapshot.baseSeq) {
      keptRequestIds.add(req.id);
    }
  }

  const network = allNetwork.filter((r) => keptRequestIds.has(r.id));
  const causalGraph = filterCausalGraph(baseGraph, retainedActionIds, keptRequestIds);
  return { network, causalGraph };
}

export function candidateSliceKey(snapshot: EnvironmentSnapshot, actions: readonly NormalizedAction[]): string {
  return `${snapshot.id}::${actions.map((a) => a.id).join(',')}`;
}

/**
 * Stage 1: Checkpoint Prefix Pruning.
 * Tries starting from newer recorded Checkpoints (newest -> oldest) to prune entire earlier pages in 1 probe.
 */
export async function runStage1CheckpointPruning(
  baseSnapshot: EnvironmentSnapshot,
  checkpoints: readonly EnvironmentSnapshot[],
  actions: readonly NormalizedAction[],
  allNetwork: readonly NetworkRecord[],
  baseGraph: CausalGraph,
  pool: ProbePool,
  evaluate: CandidateEvaluator,
  onProgress?: (evt: MinimizationProgressEvent) => void,
): Promise<{ snapshot: EnvironmentSnapshot; actions: NormalizedAction[] }> {
  const laterCheckpoints = checkpoints
    .filter((cp) => cp.id !== baseSnapshot.id && cp.baseSeq > baseSnapshot.baseSeq)
    .sort((a, b) => b.baseSeq - a.baseSeq); // newest first for maximum pruning jump

  let round = 0;
  for (const cp of laterCheckpoints) {
    if (pool.isCancelled() || pool.isBudgetExhausted()) break;
    const suffixActions = actions.filter((a) => a.seq > cp.baseSeq);
    if (suffixActions.length >= actions.length) continue;

    round += 1;
    const { network, causalGraph } = sliceNetworkAndGraphForActions(
      cp,
      suffixActions,
      allNetwork,
      baseGraph,
    );
    const key = candidateSliceKey(cp, suffixActions);
    const status = await pool.evaluateOne(
      { snapshot: cp, actions: suffixActions, network, causalGraph },
      key,
      evaluate,
    );

    const stats = pool.getStats();
    onProgress?.({
      stage: 'stage1-checkpoint',
      round,
      currentActionCount: suffixActions.length,
      bestActionCount: status === 'REPRODUCED' ? suffixActions.length : actions.length,
      currentEdgeCount: causalGraph.responseOrderEdges.length,
      probesUsed: stats.probesUsed,
      cacheHits: stats.cacheHits,
      elapsedMs: stats.elapsedMs,
      note:
        status === 'REPRODUCED'
          ? `Pruned prefix via checkpoint ${cp.id} (${actions.length} -> ${suffixActions.length} actions)`
          : `Checkpoint ${cp.id} returned ${status ?? 'SKIPPED'}`,
    });

    if (status === 'REPRODUCED') {
      return { snapshot: cp, actions: suffixActions };
    }
  }

  return { snapshot: baseSnapshot, actions: actions.slice() };
}

/**
 * Stage 2: Dependency-Aware Action-Level Parallel Delta Debugging (ddmin).
 * Each candidate action subset is causally bound to its triggered network requests & edges.
 */
export async function runStage2ActionDdmin(
  snapshot: EnvironmentSnapshot,
  initialActions: readonly NormalizedAction[],
  allNetwork: readonly NetworkRecord[],
  baseGraph: CausalGraph,
  pool: ProbePool,
  evaluate: CandidateEvaluator,
  onProgress?: (evt: MinimizationProgressEvent) => void,
): Promise<NormalizedAction[]> {
  let current = initialActions.slice();
  let round = 0;

  const makeSlice = (subset: NormalizedAction[]): CandidateSlice => {
    const { network, causalGraph } = sliceNetworkAndGraphForActions(
      snapshot,
      subset,
      allNetwork,
      baseGraph,
    );
    return { snapshot, actions: subset, network, causalGraph };
  };

  // Heuristic pre-pass: try dropping low-priority background clicks & scroll events in 1 probe
  const withoutNoise = current.filter((a) => !a.lowPriority && a.kind !== 'scroll');
  if (
    withoutNoise.length > 0 &&
    withoutNoise.length < current.length &&
    !pool.isCancelled() &&
    !pool.isBudgetExhausted()
  ) {
    round += 1;
    const noiseFreeSlice = makeSlice(withoutNoise);
    const status = await pool.evaluateOne(
      noiseFreeSlice,
      candidateSliceKey(snapshot, withoutNoise),
      evaluate,
    );
    if (status === 'REPRODUCED') {
      current = withoutNoise;
      const stats = pool.getStats();
      onProgress?.({
        stage: 'stage2-ddmin',
        round,
        currentActionCount: current.length,
        bestActionCount: current.length,
        currentEdgeCount: noiseFreeSlice.causalGraph.responseOrderEdges.length,
        probesUsed: stats.probesUsed,
        cacheHits: stats.cacheHits,
        elapsedMs: stats.elapsedMs,
        note: `Dropped noise/scroll actions (${initialActions.length} -> ${current.length})`,
      });
    }
  }

  // Also test 0-action baseline (e.g. bug triggered purely by initial page load + localStorage!)
  if (current.length > 0 && !pool.isCancelled() && !pool.isBudgetExhausted()) {
    const emptySlice = makeSlice([]);
    const status = await pool.evaluateOne(emptySlice, candidateSliceKey(snapshot, []), evaluate);
    if (status === 'REPRODUCED') {
      return [];
    }
  }

  let n = 2;
  while (current.length >= 2 && !pool.isCancelled() && !pool.isBudgetExhausted()) {
    round += 1;
    const chunks = splitIntoChunks(current, n);

    // 1. Try single halves (n === 2) for rapid binary jump reduction.
    //    For n > 2, every chunk is a strict subset of an already-tested chunk from n/2,
    //    so skipping single-chunk tests cuts redundant probes dramatically.
    if (n === 2) {
      const singleCandidates = chunks.map((chunk) => makeSlice(chunk));
      const singleRes = await pool.runFirstHit(
        singleCandidates,
        (s) => candidateSliceKey(s.snapshot, s.actions),
        evaluate,
        'REPRODUCED',
      );

      if (singleRes.hit) {
        current = singleRes.hit.actions;
        n = 2;
        const stats = pool.getStats();
        onProgress?.({
          stage: 'stage2-ddmin',
          round,
          currentActionCount: current.length,
          bestActionCount: current.length,
          currentEdgeCount: singleRes.hit.causalGraph.responseOrderEdges.length,
          probesUsed: stats.probesUsed,
          cacheHits: stats.cacheHits,
          elapsedMs: stats.elapsedMs,
          note: `Half reduction hit -> ${current.length} actions`,
        });
        continue;
      }

      if (singleRes.budgetExhausted || singleRes.cancelled) break;
    }

    // 2. Try complements (remove 1/n chunk at a time)
    const complementCandidates = chunks
      .map((_, idx) => chunks.filter((__, j) => j !== idx).flat())
      .filter((arr) => arr.length > 0 && arr.length < current.length)
      .map((subset) => makeSlice(subset));

    // When n === 2, complements ARE identical to single halves (already tested & cached!)
    if (n > 2) {
      const compRes = await pool.runFirstHit(
        complementCandidates,
        (s) => candidateSliceKey(s.snapshot, s.actions),
        evaluate,
        'REPRODUCED',
      );

      if (compRes.hit) {
        current = compRes.hit.actions;
        n = Math.max(n - 1, 2);
        const stats = pool.getStats();
        onProgress?.({
          stage: 'stage2-ddmin',
          round,
          currentActionCount: current.length,
          bestActionCount: current.length,
          currentEdgeCount: compRes.hit.causalGraph.responseOrderEdges.length,
          probesUsed: stats.probesUsed,
          cacheHits: stats.cacheHits,
          elapsedMs: stats.elapsedMs,
          note: `Complement reduction hit -> ${current.length} actions`,
        });
        continue;
      }

      if (compRes.budgetExhausted || compRes.cancelled) break;
    }

    // 3. Increase granularity up to individual actions
    if (n >= current.length) {
      break;
    }
    n = Math.min(current.length, n * 2);
  }

  return current;
}
