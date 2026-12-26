import { describe, expect, it } from 'vitest';
import type { CausalGraph, NetworkRecord } from '@rebug/protocol';
import { BarrierCoordinator } from '../src/index.js';

function mkNet(
  id: string,
  startSeq: number,
  endSeq: number,
  durationMs: number,
  body: string,
): NetworkRecord {
  return {
    id,
    url: `http://localhost:5173/api/${id}`,
    method: 'GET',
    resourceType: 'fetch',
    requestHeaders: {},
    responseStatus: 200,
    responseHeaders: { 'content-type': 'application/json' },
    responseBody: body,
    startSeq,
    endSeq,
    startPerfTime: startSeq * 100,
    endPerfTime: startSeq * 100 + durationMs,
    durationMs,
  };
}

describe('@rebug/engine BarrierCoordinator', () => {
  it('observes late live failures after cancellation and propagates real errors', async () => {
    const first = mkNet('first', 1, 4, 500, '');
    const second = mkNet('second', 2, 3, 100, '');
    const gates = new BarrierCoordinator([first, second], {
      actionTriggers: [],
      responseBeforeAction: [],
      responseOrderEdges: [
        { beforeRequestId: 'second', afterRequestId: 'first', isInversion: true, overlapMs: 100 },
      ],
    }, { mode: 'live' });
    const fail = async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      throw new Error('disconnected');
    };
    const cancelled = gates.handleInterceptedRequest(first, () => { throw Error('delivered'); }, fail);
    gates.markAborted(first.id);
    await expect(gates.handleInterceptedRequest(second, () => {}, fail)).rejects.toThrow('disconnected');
    await cancelled;
    expect(gates.getDeliveryOrder()).toEqual([]);
  });

  it('deterministically delivers Req2 before Req1 in Mock mode even when Req1 enters flight first', async () => {
    const req1 = mkNet('req_1', 2, 6, 800, '{"q":"apple"}');
    const req2 = mkNet('req_2', 4, 5, 100, '{"q":"iphone"}');

    const graph: CausalGraph = {
      actionTriggers: [
        { actionId: 'act_1', requestId: 'req_1' },
        { actionId: 'act_2', requestId: 'req_2' },
      ],
      responseOrderEdges: [
        { beforeRequestId: 'req_2', afterRequestId: 'req_1', isInversion: true, overlapMs: 100 },
      ],
      responseBeforeAction: [],
    };

    const coordinator = new BarrierCoordinator([req1, req2], graph, {
      mode: 'mock',
      postPredecessorDelayMs: 15,
    });

    const delivered: Array<{ id: string; body: string }> = [];

    // Req1 arrives first and MUST hold at gate until Req2 fulfills
    const p1 = coordinator.handleInterceptedRequest(req1, (payload) => {
      delivered.push({ id: req1.id, body: payload.body });
    });

    await coordinator.waitForActionTriggeredRequestsInFlight('act_1');
    // Req1 is held, NOT delivered yet!
    expect(delivered).toHaveLength(0);

    // Req2 arrives later, fulfills immediately, then unlocks Req1
    const p2 = coordinator.handleInterceptedRequest(req2, (payload) => {
      delivered.push({ id: req2.id, body: payload.body });
    });

    await Promise.all([p1, p2]);
    expect(delivered.map((d) => d.id)).toEqual(['req_2', 'req_1']);
    expect(coordinator.getDeliveryOrder()).toEqual(['req_2', 'req_1']);
  });

  it('buffers real backend responses in Live-Proxy mode and reorders them according to causal inversion', async () => {
    const req1 = mkNet('req_1', 2, 6, 800, '{"recorded":"apple"}');
    const req2 = mkNet('req_2', 4, 5, 100, '{"recorded":"iphone"}');

    const graph: CausalGraph = {
      actionTriggers: [],
      responseOrderEdges: [
        { beforeRequestId: 'req_2', afterRequestId: 'req_1', isInversion: true, overlapMs: 100 },
      ],
      responseBeforeAction: [],
    };

    const coordinator = new BarrierCoordinator([req1, req2], graph, {
      mode: 'live',
      postPredecessorDelayMs: 10,
    });

    const deliveredBodies: string[] = [];

    // In live mode, imagine backend ACTUALLY returns req1 faster (5ms) and req2 slower (40ms):
    // BarrierCoordinator must STILL hold req1's real response until req2's real response is delivered!
    const p1 = coordinator.handleInterceptedRequest(
      req1,
      (payload) => {
        deliveredBodies.push(payload.body);
      },
      async () => {
        await new Promise((r) => setTimeout(r, 5));
        return { status: 200, headers: {}, body: '{"live":"apple"}' };
      },
    );

    const p2 = coordinator.handleInterceptedRequest(
      req2,
      (payload) => {
        deliveredBodies.push(payload.body);
      },
      async () => {
        await new Promise((r) => setTimeout(r, 40));
        return { status: 200, headers: {}, body: '{"live":"iphone"}' };
      },
    );

    await Promise.all([p1, p2]);
    expect(deliveredBodies).toEqual(['{"live":"iphone"}', '{"live":"apple"}']);
  });

  it('unblocks immediately via markAborted and via Deadlock Guard when a predecessor never arrives', async () => {
    const req1 = mkNet('req_1', 1, 4, 50, '{"a":1}');
    const req2 = mkNet('req_2', 2, 3, 50, '{"b":2}');
    const graph: CausalGraph = {
      actionTriggers: [],
      responseOrderEdges: [
        { beforeRequestId: 'req_2', afterRequestId: 'req_1', isInversion: true, overlapMs: 50 },
      ],
      responseBeforeAction: [],
    };

    // Case 1: Predecessor explicitly aborted -> req1 releases immediately
    const c1 = new BarrierCoordinator([req1, req2], graph, {
      postPredecessorDelayMs: 0,
      maxWaitMs: 5000,
    });
    const delivered1: string[] = [];
    const p1 = c1.handleInterceptedRequest(req1, () => {
      delivered1.push('req_1');
    });
    c1.markAborted('req_2');
    await p1;
    expect(delivered1).toEqual(['req_1']);

    // Case 2: Predecessor never fires -> Deadlock Guard releases within maxWaitMs
    const c2 = new BarrierCoordinator([req1, req2], graph, {
      postPredecessorDelayMs: 0,
      maxWaitMs: 250,
    });
    const start = Date.now();
    const delivered2: string[] = [];
    await c2.handleInterceptedRequest(req1, () => {
      delivered2.push('req_1');
    });
    const elapsed = Date.now() - start;
    expect(delivered2).toEqual(['req_1']);
    expect(elapsed).toBeLessThan(1000);
    expect(c2.getWarnings().length).toBeGreaterThan(0);
  });
});
