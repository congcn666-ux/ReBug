import type {
  CausalGraph,
  EnvironmentSnapshot,
  NetworkRecord,
  ResponseOrderEdge,
} from '@rebug/protocol';
import type { NormalizedAction } from '../normalizer/index.js';
import type {
  CandidateEvaluator,
  MinimizationProgressEvent,
} from './ddmin.js';
import type { ProbePool } from './pool.js';

/**
 * Stage 3: Network Partial-Order Constraint Relaxation.
 * Processes non-inversion (incidental concurrent) edges FIRST by testing removal,
 * then tests inversion (race) edges by reversing their order (after -> before) to prove necessity:
 * - If the bug STILL reproduces without/opposite the edge -> incidental, DROPPED.
 * - If the bug DISAPPEARS -> PROVEN NECESSARY and marked `required: true`.
 */
export async function runStage3EdgeRelaxation(
  snapshot: EnvironmentSnapshot,
  actions: readonly NormalizedAction[],
  network: readonly NetworkRecord[],
  causalGraph: CausalGraph,
  pool: ProbePool,
  evaluate: CandidateEvaluator,
  onProgress?: (evt: MinimizationProgressEvent) => void,
): Promise<CausalGraph> {
  const originalEdges = causalGraph.responseOrderEdges;
  if (originalEdges.length === 0) {
    return causalGraph;
  }

  // Sort so non-inversion edges are pruned before testing inversion race edges
  const orderedEdges = originalEdges
    .slice()
    .sort((a, b) => Number(a.isInversion) - Number(b.isInversion));

  let activeEdges: ResponseOrderEdge[] = orderedEdges.map((e) => ({ ...e }));
  const requiredEdges: ResponseOrderEdge[] = [];
  let round = 0;

  for (let i = 0; i < orderedEdges.length; i++) {
    if (pool.isCancelled() || pool.isBudgetExhausted()) {
      for (let j = i; j < orderedEdges.length; j++) {
        requiredEdges.push({ ...orderedEdges[j]! });
      }
      break;
    }

    const edge = orderedEdges[i]!;
    round += 1;

    const otherEdges = activeEdges.filter(
      (e) =>
        !(e.beforeRequestId === edge.beforeRequestId && e.afterRequestId === edge.afterRequestId),
    );

    // For inversion edges, explicitly flip order (after -> before) to prove the inversion causes the bug.
    // For non-inversion edges, simply remove the constraint to check if it's incidental.
    const probeEdges: ResponseOrderEdge[] = edge.isInversion
      ? [
          ...otherEdges,
          {
            beforeRequestId: edge.afterRequestId,
            afterRequestId: edge.beforeRequestId,
            isInversion: false,
            overlapMs: edge.overlapMs,
          },
        ]
      : otherEdges;

    const probeGraph: CausalGraph = {
      ...causalGraph,
      responseOrderEdges: probeEdges,
    };

    const modeTag = edge.isInversion ? 'flip' : 'drop';
    const probeKey = `relax::${snapshot.id}::${actions.map((a) => a.id).join(',')}::${modeTag}:${edge.beforeRequestId}->${edge.afterRequestId}`;
    const status = await pool.evaluateOne(
      {
        snapshot,
        actions: actions.slice(),
        network: network.slice(),
        causalGraph: probeGraph,
      },
      probeKey,
      evaluate,
    );

    if (status === 'REPRODUCED') {
      activeEdges = otherEdges;
    } else if (status === 'NOT_REPRODUCED') {
      requiredEdges.push({ ...edge, required: true });
    } else {
      // Inconclusive: preserve ordering without claiming new evidence.
      requiredEdges.push({ ...edge });
    }

    const stats = pool.getStats();
    onProgress?.({
      stage: 'stage3-relax',
      round,
      currentActionCount: actions.length,
      bestActionCount: actions.length,
      currentEdgeCount: activeEdges.length,
      probesUsed: stats.probesUsed,
      cacheHits: stats.cacheHits,
      elapsedMs: stats.elapsedMs,
      note:
        status === 'REPRODUCED'
          ? `Dropped incidental edge ${edge.beforeRequestId} -> ${edge.afterRequestId}`
          : status === 'NOT_REPRODUCED'
            ? `Confirmed REQUIRED race edge ${edge.beforeRequestId} -> ${edge.afterRequestId}`
            : `Inconclusive probe, retained edge ${edge.beforeRequestId} -> ${edge.afterRequestId}`,
    });
  }

  return {
    ...causalGraph,
    responseOrderEdges: requiredEdges,
  };
}
