import { describe, expect, it } from 'vitest';
import type { CausalGraph, EnvironmentSnapshot, NetworkRecord } from '@rebug/protocol';
import {
  ProbePool,
  runStage1CheckpointPruning,
  runStage2ActionDdmin,
  type NormalizedAction,
} from '../src/index.js';

function mkSnap(id: string, baseSeq: number, url: string): EnvironmentSnapshot {
  return {
    id,
    baseSeq,
    url,
    viewport: { width: 1280, height: 720 },
    userAgent: 'Chrome',
    locale: 'zh-CN',
    timezone: 'Asia/Shanghai',
    localStorage: {},
    sessionStorage: {},
    cookies: [],
  };
}

function mkAct(id: string, seq: number, lowPriority = false): NormalizedAction {
  return {
    id,
    seq,
    endSeq: seq,
    perfTime: seq * 50,
    wallTime: 1700000000000 + seq * 50,
    type: 'click',
    kind: 'click',
    url: 'http://localhost:5173/bb03',
    sourceActionIds: [id],
    ...(lowPriority ? { lowPriority: true } : {}),
  };
}

describe('@rebug/engine Hierarchical Delta Debugging (Stage 1 & Stage 2)', () => {
  it('Stage 1 prunes entire earlier pages using the latest reproducing Checkpoint in 1 probe', async () => {
    const cp1 = mkSnap('chk_1', 0, 'http://localhost:5173/home');
    const cp2 = mkSnap('chk_2', 10, 'http://localhost:5173/list');
    const cp3 = mkSnap('chk_3', 20, 'http://localhost:5173/checkout');

    const actions = [
      ...Array.from({ length: 10 }, (_, i) => mkAct(`early_${i}`, i + 1)),
      ...Array.from({ length: 10 }, (_, i) => mkAct(`mid_${i}`, i + 11)),
      mkAct('req_a', 21),
      mkAct('req_b', 22),
      mkAct('req_c', 23),
    ];

    const pool = new ProbePool({ concurrency: 2 });
    const graph: CausalGraph = {
      actionTriggers: [],
      responseOrderEdges: [],
      responseBeforeAction: [],
    };

    const stage1 = await runStage1CheckpointPruning(
      cp1,
      [cp1, cp2, cp3],
      actions,
      [],
      graph,
      pool,
      async (slice) => {
        const ids = new Set(slice.actions.map((a) => a.id));
        return ids.has('req_a') && ids.has('req_b') && ids.has('req_c')
          ? 'REPRODUCED'
          : 'NOT_REPRODUCED';
      },
    );

    expect(stage1.snapshot.id).toBe('chk_3');
    expect(stage1.actions.map((a) => a.id)).toEqual(['req_a', 'req_b', 'req_c']);
    expect(pool.getStats().probesUsed).toBe(1);
  });

  it('Stage 2 reduces 35 actions (31 noise + 4 required) down to the exact 4 required actions with causal network binding', async () => {
    const snap = mkSnap('chk_1', 0, 'http://localhost:5173/bb03');
    const actions: NormalizedAction[] = [];
    for (let i = 1; i <= 35; i++) {
      // Spread the 4 required actions across the 35-step trace: #4, #14, #27, #35
      const isRequired = i === 4 || i === 14 || i === 27 || i === 35;
      actions.push(mkAct(isRequired ? `must_${i}` : `noise_${i}`, i, !isRequired && i % 3 === 0));
    }

    const network: NetworkRecord[] = [
      {
        id: 'net_mount',
        url: 'http://localhost:5173/api/init',
        method: 'GET',
        resourceType: 'fetch',
        requestHeaders: {},
        responseStatus: 200,
        startSeq: 0,
        endSeq: 1,
        startPerfTime: 10,
        endPerfTime: 20,
        durationMs: 10,
      },
      {
        id: 'net_noise',
        url: 'http://localhost:5173/api/noise',
        method: 'GET',
        resourceType: 'fetch',
        requestHeaders: {},
        responseStatus: 200,
        startSeq: 5,
        endSeq: 6,
        startPerfTime: 250,
        endPerfTime: 260,
        durationMs: 10,
      },
      {
        id: 'net_must',
        url: 'http://localhost:5173/api/checkout',
        method: 'POST',
        resourceType: 'fetch',
        requestHeaders: {},
        responseStatus: 200,
        startSeq: 35,
        endSeq: 36,
        startPerfTime: 1750,
        endPerfTime: 1800,
        durationMs: 50,
      },
    ];

    const graph: CausalGraph = {
      actionTriggers: [
        { actionId: 'noise_5', requestId: 'net_noise' },
        { actionId: 'must_35', requestId: 'net_must' },
      ],
      responseOrderEdges: [],
      responseBeforeAction: [],
    };

    const pool = new ProbePool({ concurrency: 4 });
    const progressEvents: number[] = [];

    const minimal = await runStage2ActionDdmin(
      snap,
      actions,
      network,
      graph,
      pool,
      async (slice) => {
        const ids = new Set(slice.actions.map((a) => a.id));
        const netIds = new Set(slice.network.map((r) => r.id));
        // Verify unattributed mount request is ALWAYS preserved while noise_5's request drops when noise_5 drops
        if (!netIds.has('net_mount')) return 'INVALID';
        if (ids.has('must_4') && ids.has('must_14') && ids.has('must_27') && ids.has('must_35')) {
          return netIds.has('net_must') ? 'REPRODUCED' : 'INVALID';
        }
        return ids.has('must_35') && !ids.has('must_4') ? 'INVALID' : 'NOT_REPRODUCED';
      },
      (evt) => progressEvents.push(evt.bestActionCount),
    );

    expect(minimal.map((a) => a.id)).toEqual(['must_4', 'must_14', 'must_27', 'must_35']);
    expect(progressEvents.length).toBeGreaterThan(0);
    // 4 spread-out required elements across 35 steps with concurrency=4 (batched parallel probes)
    expect(pool.getStats().probesUsed).toBeLessThan(70);
  });
});
