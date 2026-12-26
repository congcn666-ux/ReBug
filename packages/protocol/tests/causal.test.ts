import { describe, expect, it } from 'vitest';
import {
  buildCausalGraph,
  filterCausalGraph,
  type ActionEvent,
  type NetworkRecord,
} from '../src/index.js';

function mkAction(
  id: string,
  seq: number,
  perfTime: number,
  type: ActionEvent['type'] = 'click',
): ActionEvent {
  return {
    id,
    seq,
    perfTime,
    wallTime: 1700000000000 + perfTime,
    type,
    url: 'http://localhost:5173/products',
  };
}

function mkNet(
  id: string,
  startSeq: number,
  endSeq: number,
  startPerfTime: number,
  endPerfTime: number,
): NetworkRecord {
  return {
    id,
    url: `http://localhost:5173/api/${id}`,
    method: 'GET',
    resourceType: 'fetch',
    requestHeaders: {},
    responseStatus: 200,
    startSeq,
    endSeq,
    startPerfTime,
    endPerfTime,
    durationMs: endPerfTime - startPerfTime,
  };
}

describe('@rebug/protocol CausalGraphBuilder', () => {
  it('does not create responseOrderEdges for purely serial requests', () => {
    const actions = [mkAction('a1', 1, 100), mkAction('a2', 4, 500)];
    const network = [mkNet('r1', 2, 3, 120, 220), mkNet('r2', 5, 6, 520, 620)];

    const graph = buildCausalGraph(actions, network);
    expect(graph.actionTriggers).toEqual([
      { actionId: 'a1', requestId: 'r1' },
      { actionId: 'a2', requestId: 'r2' },
    ]);
    expect(graph.responseOrderEdges).toEqual([]);
    expect(graph.responseBeforeAction).toEqual([{ requestId: 'r1', actionId: 'a2' }]);
  });

  it('detects normal concurrent ordering (non-inversion)', () => {
    const actions = [mkAction('a1', 1, 100), mkAction('a2', 3, 200)];
    const network = [mkNet('r1', 2, 5, 110, 400), mkNet('r2', 4, 6, 210, 500)];

    const graph = buildCausalGraph(actions, network);
    expect(graph.responseOrderEdges).toEqual([
      {
        beforeRequestId: 'r1',
        afterRequestId: 'r2',
        isInversion: false,
        overlapMs: 190,
      },
    ]);
  });

  it('detects classic search race inversion (B starts after A but finishes before A)', () => {
    const actions = [
      mkAction('a1', 1, 100, 'input'),
      mkAction('a2', 3, 300, 'input'),
    ];
    const network = [
      mkNet('rA', 2, 6, 110, 910), // sent first, finishes last
      mkNet('rB', 4, 5, 310, 410), // sent second, finishes first!
    ];

    const graph = buildCausalGraph(actions, network);
    expect(graph.actionTriggers).toEqual([
      { actionId: 'a1', requestId: 'rA' },
      { actionId: 'a2', requestId: 'rB' },
    ]);
    expect(graph.responseOrderEdges).toEqual([
      {
        beforeRequestId: 'rB',
        afterRequestId: 'rA',
        isInversion: true,
        overlapMs: 100,
      },
    ]);
  });

  it('handles 3-request interleaved chain accurately', () => {
    // r1: [100..900] (seq 1..6)
    // r2: [200..500] (seq 2..4) -> finishes before r1 (inversion)
    // r3: [300..400] (seq 3..3? let's use distinct seqs: r1:1..6, r2:2..5, r3:3..4)
    const network = [
      mkNet('r1', 1, 6, 100, 900),
      mkNet('r2', 2, 5, 200, 500),
      mkNet('r3', 3, 4, 300, 400),
    ];

    const graph = buildCausalGraph([], network);
    expect(graph.responseOrderEdges).toEqual([
      { beforeRequestId: 'r2', afterRequestId: 'r1', isInversion: true, overlapMs: 300 },
      { beforeRequestId: 'r3', afterRequestId: 'r1', isInversion: true, overlapMs: 100 },
      { beforeRequestId: 'r3', afterRequestId: 'r2', isInversion: true, overlapMs: 100 },
    ]);
  });

  it('ignores scroll actions and background polling requests beyond 1500ms trigger window', () => {
    const actions = [
      mkAction('a1', 1, 100, 'click'),
      mkAction('s1', 2, 200, 'scroll'),
    ];
    const network = [
      mkNet('rScrollSoon', 3, 4, 250, 350), // should attribute to a1, NOT scroll s1
      mkNet('rPollLate', 5, 6, 4000, 4100), // 3900ms after a1 -> should NOT attribute
    ];

    const graph = buildCausalGraph(actions, network);
    expect(graph.actionTriggers).toEqual([{ actionId: 'a1', requestId: 'rScrollSoon' }]);
  });

  it('filters causal graph edges consistently during minimization', () => {
    const actions = [mkAction('a1', 1, 100), mkAction('a2', 3, 200), mkAction('a3', 7, 600)];
    const network = [mkNet('r1', 2, 6, 110, 500), mkNet('r2', 4, 5, 210, 310)];
    const graph = buildCausalGraph(actions, network);

    const filtered = filterCausalGraph(graph, new Set(['a2', 'a3']), new Set(['r2']));
    expect(filtered.actionTriggers).toEqual([{ actionId: 'a2', requestId: 'r2' }]);
    expect(filtered.responseOrderEdges).toEqual([]);
    expect(filtered.responseBeforeAction).toEqual([{ requestId: 'r2', actionId: 'a3' }]);
  });
});
