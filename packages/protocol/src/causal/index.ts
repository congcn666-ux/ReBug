import type {
  ActionEvent,
  ActionTriggerEdge,
  CausalGraph,
  NetworkRecord,
  ResponseBeforeActionEdge,
  ResponseOrderEdge,
} from '../schemas.js';

export interface CausalGraphOptions {
  /** Max time delta (ms) between a user action and a request it triggers. Default: 1500ms */
  maxTriggerWindowMs?: number;
  /** Max time delta (ms) between a response completing and a subsequent action depending on it. Default: 5000ms */
  maxResponseBeforeActionWindowMs?: number;
}

const DEFAULT_TRIGGER_WINDOW_MS = 1500;
const DEFAULT_RESPONSE_BEFORE_ACTION_WINDOW_MS = 5000;

function isTriggerCandidateAction(action: ActionEvent): boolean {
  return action.type !== 'scroll';
}

/**
 * Builds the Action <-> Network causal dependency and race-inversion graph
 * from recorded actions and network traffic using global logical sequence numbers (`seq`)
 * and high-resolution timestamps (`perfTime`).
 */
export function buildCausalGraph(
  actions: readonly ActionEvent[],
  network: readonly NetworkRecord[],
  options: CausalGraphOptions = {},
): CausalGraph {
  const maxTriggerWindowMs = options.maxTriggerWindowMs ?? DEFAULT_TRIGGER_WINDOW_MS;
  const maxResponseBeforeActionWindowMs =
    options.maxResponseBeforeActionWindowMs ?? DEFAULT_RESPONSE_BEFORE_ACTION_WINDOW_MS;

  const nonScrollActions = actions
    .filter(isTriggerCandidateAction)
    .slice()
    .sort((a, b) => a.seq - b.seq || a.perfTime - b.perfTime);

  const actionById = new Map<string, ActionEvent>();
  for (const act of actions) {
    actionById.set(act.id, act);
  }

  const sortedNetwork = network
    .slice()
    .sort((a, b) => a.startSeq - b.startSeq || a.startPerfTime - b.startPerfTime);

  // 1. Action -> Request trigger attribution
  const actionTriggers: ActionTriggerEdge[] = [];
  for (const req of sortedNetwork) {
    if (req.triggeredByActionId && actionById.has(req.triggeredByActionId)) {
      actionTriggers.push({ actionId: req.triggeredByActionId, requestId: req.id });
      continue;
    }

    let matchedAction: ActionEvent | undefined;
    for (let i = nonScrollActions.length - 1; i >= 0; i--) {
      const act = nonScrollActions[i]!;
      if (act.seq >= req.startSeq) continue;
      const deltaMs = req.startPerfTime - act.perfTime;
      if (deltaMs >= 0 && deltaMs <= maxTriggerWindowMs) {
        matchedAction = act;
      }
      // Because nonScrollActions is sorted by seq ascending, the latest action before startSeq
      // is the closest causal candidate; if it's already outside the window, earlier ones are too.
      break;
    }

    if (matchedAction) {
      actionTriggers.push({ actionId: matchedAction.id, requestId: req.id });
    }
  }

  // 2. Request <-> Request concurrent partial-order & race-inversion detection
  const responseOrderEdges: ResponseOrderEdge[] = [];
  for (let i = 0; i < sortedNetwork.length; i++) {
    const rEarly = sortedNetwork[i]!;
    for (let j = i + 1; j < sortedNetwork.length; j++) {
      const rLate = sortedNetwork[j]!;

      // Purely serial requests (rEarly completed strictly before rLate started) do not overlap
      const logicallyOverlaps = rLate.startSeq < rEarly.endSeq;
      const physicallyOverlaps = rLate.startPerfTime < rEarly.endPerfTime;
      if (!logicallyOverlaps && !physicallyOverlaps) {
        continue;
      }

      const overlapStart = Math.max(rEarly.startPerfTime, rLate.startPerfTime);
      const overlapEnd = Math.min(rEarly.endPerfTime, rLate.endPerfTime);
      const overlapMs = Math.max(0, Number((overlapEnd - overlapStart).toFixed(3)));

      const isInversion =
        rLate.endSeq < rEarly.endSeq ||
        (rLate.endSeq === rEarly.endSeq && rLate.endPerfTime < rEarly.endPerfTime);

      if (isInversion) {
        responseOrderEdges.push({
          beforeRequestId: rLate.id,
          afterRequestId: rEarly.id,
          isInversion: true,
          overlapMs,
        });
      } else {
        responseOrderEdges.push({
          beforeRequestId: rEarly.id,
          afterRequestId: rLate.id,
          isInversion: false,
          overlapMs,
        });
      }
    }
  }

  // 3. Request -> Action UI barrier (link responses finishing right before the next user action)
  const responseBeforeAction: ResponseBeforeActionEdge[] = [];
  for (let i = 0; i < nonScrollActions.length; i++) {
    const act = nonScrollActions[i]!;
    const prevActSeq = i > 0 ? nonScrollActions[i - 1]!.seq : -1;

    for (const req of sortedNetwork) {
      if (req.endSeq >= act.seq) continue;
      if (req.endSeq <= prevActSeq) continue;
      const deltaMs = act.perfTime - req.endPerfTime;
      if (deltaMs >= 0 && deltaMs <= maxResponseBeforeActionWindowMs) {
        responseBeforeAction.push({ requestId: req.id, actionId: act.id });
      }
    }
  }

  return {
    actionTriggers,
    responseOrderEdges,
    responseBeforeAction,
  };
}

/**
 * Filters a CausalGraph to only retain edges whose endpoints belong to the given ID sets.
 * Used during Delta Debugging minimization to keep graph references consistent.
 */
export function filterCausalGraph(
  graph: CausalGraph,
  retainedActionIds: ReadonlySet<string>,
  retainedRequestIds: ReadonlySet<string>,
): CausalGraph {
  return {
    actionTriggers: graph.actionTriggers.filter(
      (e) => retainedActionIds.has(e.actionId) && retainedRequestIds.has(e.requestId),
    ),
    responseOrderEdges: graph.responseOrderEdges.filter(
      (e) =>
        retainedRequestIds.has(e.beforeRequestId) && retainedRequestIds.has(e.afterRequestId),
    ),
    responseBeforeAction: graph.responseBeforeAction.filter(
      (e) => retainedRequestIds.has(e.requestId) && retainedActionIds.has(e.actionId),
    ),
  };
}
