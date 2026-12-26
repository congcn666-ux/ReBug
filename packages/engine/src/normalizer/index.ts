import type { ActionEvent, CausalGraph, LocatorBundle, NetworkRecord } from '@rebug/protocol';

export type NormalizedActionKind =
  | 'fill'
  | 'click'
  | 'dblclick'
  | 'check'
  | 'select'
  | 'keydown'
  | 'submit'
  | 'navigate'
  | 'scroll';

export interface NormalizedAction extends ActionEvent {
  kind: NormalizedActionKind;
  sourceActionIds: string[];
  endSeq: number;
}

const STATIC_NON_INTERACTIVE_TAGS = new Set([
  'div',
  'span',
  'p',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'aside',
  'body',
  'html',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);

function locatorIdentity(loc: LocatorBundle | undefined): string {
  if (!loc) return '';
  if (loc.testId) return `testid:${loc.testId}`;
  if (loc.id) return `id:${loc.id}`;
  return `css:${loc.cssSelector}|xpath:${loc.xpath}`;
}

function isSameLocator(a: LocatorBundle | undefined, b: LocatorBundle | undefined): boolean {
  const idA = locatorIdentity(a);
  const idB = locatorIdentity(b);
  return idA.length > 0 && idA === idB;
}

function isCheckboxOrRadio(action: ActionEvent): boolean {
  const role = action.locator?.role?.role;
  return role === 'checkbox' || role === 'radio';
}

function isTextFillCandidate(action: ActionEvent): boolean {
  if (action.type === 'input') return true;
  if (action.type === 'change' && !isCheckboxOrRadio(action)) {
    const tag = action.locator?.tagName?.toLowerCase();
    return tag === 'input' || tag === 'textarea';
  }
  return false;
}

function hasNetworkStartBetween(
  networkStartSeqs: readonly number[],
  seqA: number,
  seqB: number,
): boolean {
  for (const s of networkStartSeqs) {
    if (s > seqA && s < seqB) return true;
  }
  return false;
}

function mapBaseKind(action: ActionEvent): NormalizedActionKind {
  if (action.type === 'input') return 'fill';
  if (action.type === 'change') {
    return isCheckboxOrRadio(action) ? 'check' : 'fill';
  }
  return action.type;
}

/**
 * Normalizes a raw captured ActionEvent stream into atomic semantic actions:
 * 1. Coalesces consecutive input/change events on the same element into a single `fill`,
 *    EXCEPT whenever a network request was initiated (`startSeq`) between two inputs —
 *    in that case it MUST split into separate `fill` actions to preserve search race conditions!
 * 2. Coalesces consecutive `scroll` events into the final scroll position.
 * 3. Flags no-op static background clicks (no network/nav side effects) as `lowPriority: true`.
 */
export function normalizeActions(
  actions: readonly ActionEvent[],
  network: readonly NetworkRecord[] = [],
): NormalizedAction[] {
  const sorted = actions.slice().sort((a, b) => a.seq - b.seq || a.perfTime - b.perfTime);
  const networkStartSeqs = network.map((n) => n.startSeq).sort((a, b) => a - b);

  const result: NormalizedAction[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const act = sorted[i]!;
    const prev = result[result.length - 1];

    // 1. Coalesce consecutive text input/change on the same element ONLY if no network request started between them
    if (
      prev &&
      prev.kind === 'fill' &&
      isTextFillCandidate(act) &&
      isSameLocator(prev.locator, act.locator) &&
      !hasNetworkStartBetween(networkStartSeqs, prev.endSeq, act.seq)
    ) {
      prev.value = act.value;
      prev.endSeq = act.seq;
      prev.perfTime = act.perfTime;
      prev.wallTime = act.wallTime;
      prev.sourceActionIds.push(act.id);
      prev.isSyntheticGroup = true;
      continue;
    }

    // 2. Coalesce consecutive scroll events
    if (prev && prev.kind === 'scroll' && act.type === 'scroll') {
      prev.scrollPos = act.scrollPos;
      prev.endSeq = act.seq;
      prev.perfTime = act.perfTime;
      prev.wallTime = act.wallTime;
      prev.sourceActionIds.push(act.id);
      prev.isSyntheticGroup = true;
      continue;
    }

    const kind = mapBaseKind(act);
    const normalized: NormalizedAction = {
      ...act,
      kind,
      sourceActionIds: [act.id],
      endSeq: act.seq,
    };
    result.push(normalized);
  }

  // 3. Mark likely no-op static background clicks as lowPriority (guides minimizer heuristics)
  for (let i = 0; i < result.length; i++) {
    const act = result[i]!;
    if (act.kind !== 'click') continue;
    const loc = act.locator;
    if (!loc) continue;

    const isStaticTag = STATIC_NON_INTERACTIVE_TAGS.has(loc.tagName.toLowerCase());
    const hasInteractiveSemantics = Boolean(loc.testId || loc.role);
    if (!isStaticTag || hasInteractiveSemantics) continue;

    const triggeredNetwork = network.some(
      (n) =>
        n.startSeq > act.seq &&
        n.startPerfTime >= act.perfTime &&
        n.startPerfTime - act.perfTime <= 1500,
    );
    const nextAction = result[i + 1];
    const triggeredNav =
      nextAction?.kind === 'navigate' && nextAction.perfTime - act.perfTime <= 1000;

    if (!triggeredNetwork && !triggeredNav) {
      act.lowPriority = true;
    }
  }

  return result;
}

/**
 * Remaps a CausalGraph's raw action IDs to their canonical NormalizedAction IDs.
 */
export function remapCausalGraphForNormalizedActions(
  graph: CausalGraph,
  normalized: readonly NormalizedAction[],
): CausalGraph {
  const rawToCanonical = new Map<string, string>();
  for (const act of normalized) {
    rawToCanonical.set(act.id, act.id);
    for (const srcId of act.sourceActionIds) {
      rawToCanonical.set(srcId, act.id);
    }
  }

  const seenTriggers = new Set<string>();
  const actionTriggers = [];
  for (const edge of graph.actionTriggers) {
    const canonical = rawToCanonical.get(edge.actionId) ?? edge.actionId;
    const key = `${canonical}|${edge.requestId}`;
    if (!seenTriggers.has(key)) {
      seenTriggers.add(key);
      actionTriggers.push({ actionId: canonical, requestId: edge.requestId });
    }
  }

  const seenRespBefore = new Set<string>();
  const responseBeforeAction = [];
  for (const edge of graph.responseBeforeAction) {
    const canonical = rawToCanonical.get(edge.actionId) ?? edge.actionId;
    const key = `${edge.requestId}|${canonical}`;
    if (!seenRespBefore.has(key)) {
      seenRespBefore.add(key);
      responseBeforeAction.push({ requestId: edge.requestId, actionId: canonical });
    }
  }

  return {
    actionTriggers,
    responseOrderEdges: graph.responseOrderEdges.slice(),
    responseBeforeAction,
  };
}
