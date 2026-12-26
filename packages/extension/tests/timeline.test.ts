import { it, expect } from 'vitest';
import { LogicalClock } from '@rebug/capture-core';
import { buildCausalGraph } from '@rebug/protocol';
import { orderRecording } from '../src/shared/timeline.js';

it('aligns independent clocks to one document without changing normal session origins', () => {
  let time = 21;
  const source = { perfNow: () => time, wallNow: () => 0 };
  const early = new LogicalClock(source, 0);
  time = 42;
  const late = new LogicalClock(source, 0);
  const normal = new LogicalClock(source);
  time = 57;
  expect([early.perfNow(), late.perfNow(), normal.perfNow()]).toEqual([57, 57, 15]);
});

it('merges tied timestamps and delayed bodies without mutating live buffer records', () => {
  const url = 'https://example.test';
  const snapshot = {
    id: 'base',
    baseSeq: 0,
    url,
    viewport: { width: 640, height: 480 },
    userAgent: 'Test',
    locale: 'en',
    timezone: 'UTC',
    cookies: [],
    localStorage: {},
    sessionStorage: {},
  };
  const network = {
    method: 'GET',
    resourceType: 'fetch' as const,
    url,
    requestHeaders: {},
    responseStatus: 200,
  };
  const input = { type: 'input' as const, wallTime: 100, url };
  const data = {
    snapshot,
    checkpoints: [snapshot, { ...snapshot, id: 'next', baseSeq: 2 }],
    actions: [
      { ...input, id: 'a', seq: 1, perfTime: 10 },
      { ...input, id: 'b', seq: 2, perfTime: 20 },
      { ...input, type: 'navigate' as const, id: 'nav', seq: 4, perfTime: 30 },
    ],
    network: [
      {
        ...network,
        id: 'fast',
        startPerfTime: 20,
        endPerfTime: 25,
        durationMs: 5,
        startSeq: 2,
        endSeq: 3,
      },
      {
        ...network,
        id: 'slow',
        startPerfTime: 10,
        endPerfTime: 40,
        durationMs: 30,
        startSeq: 1,
        endSeq: 6,
      },
    ],
    diagnostics: [
      {
        id: 'err',
        kind: 'console-error' as const,
        seq: 5,
        perfTime: 30,
        wallTime: 100,
        message: 'Example',
      },
    ],
    epochCount: 2,
    inFlightCount: 0,
  };
  const result = orderRecording(data);
  expect(result.actions.map((a) => a.seq)).toEqual([1, 3, 6]);
  expect(result.network.map((n) => [n.startSeq, n.endSeq])).toEqual([
    [2, 8],
    [4, 5],
  ]);
  expect(result.diagnostics[0]?.seq).toBe(7);
  expect(result.checkpoints[1]?.baseSeq).toBe(3);
  const graph = buildCausalGraph(result.actions, result.network);
  expect(graph.actionTriggers).toEqual([
    { actionId: 'a', requestId: 'slow' },
    { actionId: 'b', requestId: 'fast' },
  ]);
  expect(graph.responseOrderEdges[0]).toMatchObject({
    isInversion: true,
    beforeRequestId: 'fast',
    afterRequestId: 'slow',
  });
  expect(data.actions[1]?.seq).toBe(2);
  expect(data.network[0]?.startSeq).toBe(2);
  expect(orderRecording(data)).toEqual(result);
});
