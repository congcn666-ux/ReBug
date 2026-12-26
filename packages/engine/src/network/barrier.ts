import type { CausalGraph, NetworkRecord } from '@rebug/protocol';

export type ReplayMode = 'mock' | 'live';

export interface Deferred<T = void> {
  readonly promise: Promise<T>;
  readonly isSettled: () => boolean;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

export function createDeferred<T = void>(): Deferred<T> {
  let settled = false;
  let resolveFn!: (value: T) => void;
  let rejectFn!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolveFn = (val) => {
      if (settled) return;
      settled = true;
      res(val);
    };
    rejectFn = (err) => {
      if (settled) return;
      settled = true;
      rej(err);
    };
  });
  return {
    promise,
    isSettled: () => settled,
    resolve: resolveFn,
    reject: rejectFn,
  };
}

export interface BarrierTraceEvent {
  type:
    | 'request-in-flight'
    | 'request-waiting-predecessors'
    | 'request-fulfilled'
    | 'request-aborted'
    | 'deadlock-guard-triggered';
  requestId: string;
  predecessors?: string[];
  detail?: string;
  timestampMs: number;
}

export interface BarrierCoordinatorOptions {
  mode?: ReplayMode;
  /** Short paint settle pause after predecessor finishes before releasing successor (ms). Default: 50 */
  postPredecessorDelayMs?: number;
  /** Upper bound for deadlock guard timeout (ms). Default: 8000 */
  maxWaitMs?: number;
  /** Timeout while waiting for an action's triggered request to enter flight (ms). Default: 2500 */
  inFlightWaitTimeoutMs?: number;
  /** Optional observer for real-time CLI / Studio WebSocket streaming */
  onEvent?: (event: BarrierTraceEvent) => void;
}

export interface FulfillPayload {
  status: number;
  headers: Record<string, string>;
  body: string;
  errorText?: string;
}

interface RequestGate {
  record: NetworkRecord;
  inFlight: Deferred<void>;
  fulfilled: Deferred<void>;
  predecessors: Set<string>;
  aborted: boolean;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}

function waitWithTimeout(promise: Promise<void>, timeoutMs: number): Promise<'resolved' | 'timeout'> {
  if (timeoutMs <= 0) return Promise.resolve('timeout');
  return new Promise((resolve) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        resolve('timeout');
      }
    }, timeoutMs);

    promise.then(
      () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve('resolved');
        }
      },
      () => {
        if (!done) {
          done = true;
          clearTimeout(timer);
          resolve('resolved');
        }
      },
    );
  });
}

/**
 * Coordinates Playwright UI action execution and intercepted network responses so that:
 * 1. Actions wait for prerequisite responses (`responseBeforeAction`).
 * 2. Actions wait for triggered requests to enter flight before dispatching the next competing action (`actionTriggers`).
 * 3. Overlapping / race-inverted network responses are strictly delivered in recorded happens-before order
 *    (`responseOrderEdges`), in both offline Mock mode and Live-Proxy mode.
 * 4. Deadlock Guard prevents hangs whenever a request is aborted (e.g., after a bug fix) or pruned during minimization.
 */
export class BarrierCoordinator {
  readonly mode: ReplayMode;
  private readonly postPredecessorDelayMs: number;
  private readonly maxWaitMs: number;
  private readonly inFlightWaitTimeoutMs: number;
  private readonly onEvent?: (event: BarrierTraceEvent) => void;

  private readonly gates = new Map<string, RequestGate>();
  private readonly actionToRequests = new Map<string, string[]>();
  private readonly actionPrerequisites = new Map<string, string[]>();
  private readonly activeInFlightPromises = new Set<Promise<void>>();
  private readonly deliveryOrder: string[] = [];
  private readonly warnings: string[] = [];
  private releasedAll = false;

  constructor(
    network: readonly NetworkRecord[],
    causalGraph: CausalGraph,
    options: BarrierCoordinatorOptions = {},
  ) {
    this.mode = options.mode ?? 'mock';
    this.postPredecessorDelayMs = options.postPredecessorDelayMs ?? 50;
    this.maxWaitMs = options.maxWaitMs ?? 8000;
    this.inFlightWaitTimeoutMs = options.inFlightWaitTimeoutMs ?? 2500;
    this.onEvent = options.onEvent;

    for (const record of network) {
      this.gates.set(record.id, {
        record,
        inFlight: createDeferred(),
        fulfilled: createDeferred(),
        predecessors: new Set(),
        aborted: false,
      });
    }

    // Populate responseOrderEdges with DAG cycle protection
    for (const edge of causalGraph.responseOrderEdges) {
      if (edge.beforeRequestId === edge.afterRequestId) continue;
      if (!this.gates.has(edge.beforeRequestId) || !this.gates.has(edge.afterRequestId)) continue;
      if (this.wouldCreateCycle(edge.beforeRequestId, edge.afterRequestId)) {
        this.warnings.push(
          `Skipped cyclic response order edge ${edge.beforeRequestId} -> ${edge.afterRequestId}`,
        );
        continue;
      }
      this.gates.get(edge.afterRequestId)!.predecessors.add(edge.beforeRequestId);
    }

    // Index Action -> Triggered Requests
    for (const edge of causalGraph.actionTriggers) {
      if (!this.gates.has(edge.requestId)) continue;
      const list = this.actionToRequests.get(edge.actionId) ?? [];
      list.push(edge.requestId);
      this.actionToRequests.set(edge.actionId, list);
    }

    // Index Response -> Dependent Action barriers
    for (const edge of causalGraph.responseBeforeAction) {
      if (!this.gates.has(edge.requestId)) continue;
      const list = this.actionPrerequisites.get(edge.actionId) ?? [];
      list.push(edge.requestId);
      this.actionPrerequisites.set(edge.actionId, list);
    }
  }

  private emit(event: Omit<BarrierTraceEvent, 'timestampMs'>): void {
    this.onEvent?.({ ...event, timestampMs: Date.now() });
  }

  private wouldCreateCycle(beforeId: string, afterId: string): boolean {
    // Check if `beforeId` already transitively depends on `afterId`
    const visited = new Set<string>();
    const stack = [beforeId];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (curr === afterId) return true;
      if (visited.has(curr)) continue;
      visited.add(curr);
      const gate = this.gates.get(curr);
      if (gate) {
        for (const pred of gate.predecessors) {
          stack.push(pred);
        }
      }
    }
    return false;
  }

  /**
   * Computes adaptive deadlock timeout for a request waiting on predecessors.
   */
  private computeAdaptiveTimeout(record: NetworkRecord): number {
    const heuristic = Math.round(record.durationMs * 2 + 1500);
    return Math.max(200, Math.min(heuristic, this.maxWaitMs));
  }

  /**
   * Called by ActionRunner BEFORE executing an action that depends on earlier responses.
   */
  async waitForResponsesBeforeAction(actionId: string): Promise<void> {
    if (this.releasedAll) return;
    const prereqs = this.actionPrerequisites.get(actionId);
    if (!prereqs || prereqs.length === 0) return;

    await Promise.all(
      prereqs.map(async (reqId) => {
        const gate = this.gates.get(reqId);
        if (!gate || gate.fulfilled.isSettled()) return;
        const timeout = this.computeAdaptiveTimeout(gate.record);
        const res = await waitWithTimeout(gate.fulfilled.promise, timeout);
        if (res === 'timeout') {
          this.warnings.push(`Deadlock guard released action ${actionId} waiting on ${reqId}`);
          this.emit({
            type: 'deadlock-guard-triggered',
            requestId: reqId,
            detail: `Action ${actionId} timed out waiting for response ${reqId}`,
          });
        }
      }),
    );
  }

  /**
   * Called by ActionRunner AFTER executing an action so competing requests enter flight
   * before the next action fires (essential for search race conditions).
   */
  async waitForActionTriggeredRequestsInFlight(actionId: string): Promise<void> {
    if (this.releasedAll) return;
    const triggered = this.actionToRequests.get(actionId);
    if (!triggered || triggered.length === 0) return;

    await Promise.all(
      triggered.map(async (reqId) => {
        const gate = this.gates.get(reqId);
        if (!gate || gate.inFlight.isSettled()) return;
        const res = await waitWithTimeout(gate.inFlight.promise, this.inFlightWaitTimeoutMs);
        if (res === 'timeout') {
          this.warnings.push(`Action ${actionId} did not trigger expected request ${reqId} within timeout`);
          this.emit({
            type: 'deadlock-guard-triggered',
            requestId: reqId,
            detail: `Expected triggered request ${reqId} never entered flight`,
          });
          // Mark as fulfilled so any downstream barrier waiting on it won't hang!
          gate.fulfilled.resolve();
        }
      }),
    );
  }

  /**
   * Intercepts a matched request, enforces happens-before barriers, and delivers either
   * the recorded mock response or the buffered live response in exact order.
   */
  async handleInterceptedRequest(
    record: NetworkRecord,
    deliver: (payload: FulfillPayload) => Promise<void> | void,
    fetchLive?: () => Promise<FulfillPayload>,
  ): Promise<void> {
    const gate = this.gates.get(record.id);
    if (!gate) {
      // Unmanaged request: deliver immediately
      const payload =
        this.mode === 'live' && fetchLive
          ? await fetchLive()
          : {
              status: record.responseStatus ?? 200,
              headers: record.responseHeaders ?? {},
              body: record.responseBody ?? '',
              ...(record.errorText ? { errorText: record.errorText } : {}),
            };
      await deliver(payload);
      return;
    }

    const runPromise = (async () => {
      // 1. Signal that this request is now in flight
      gate.inFlight.resolve();
      this.emit({ type: 'request-in-flight', requestId: record.id });

      // 2. In live-proxy mode, kick off the real backend fetch right away while waiting on barriers
      // Observe failure immediately. A cancelled request may leave the gate before
      // route.fetch rejects, in which case nobody would await the original promise.
      const liveFetchPromise =
        this.mode === 'live' && fetchLive
          ? Promise.resolve().then(fetchLive).then(
              (payload) => ({ payload }),
              (error: unknown) => ({ error }),
            )
          : null;

      // 3. Wait for all happens-before predecessor requests to fulfill
      const preds = Array.from(gate.predecessors);
      if (preds.length > 0 && !this.releasedAll && !gate.aborted) {
        this.emit({
          type: 'request-waiting-predecessors',
          requestId: record.id,
          predecessors: preds,
        });

        const timeout = this.computeAdaptiveTimeout(record);
        await Promise.all(
          preds.map(async (predId) => {
            const predGate = this.gates.get(predId);
            if (!predGate || predGate.fulfilled.isSettled()) return;
            const res = await waitWithTimeout(predGate.fulfilled.promise, timeout);
            if (res === 'timeout') {
              this.warnings.push(
                `Deadlock guard released ${record.id} after waiting ${timeout}ms on predecessor ${predId}`,
              );
              this.emit({
                type: 'deadlock-guard-triggered',
                requestId: record.id,
                predecessors: [predId],
                detail: `Predecessor ${predId} timed out`,
              });
            }
          }),
        );

        // Brief render-frame settle pause so predecessor's DOM update paints before successor arrives
        if (!this.releasedAll && !gate.aborted && this.postPredecessorDelayMs > 0) {
          await sleep(this.postPredecessorDelayMs);
        }
      }

      if (gate.aborted) {
        gate.fulfilled.resolve();
        return;
      }

      // 4. Resolve payload (live or mock) and deliver to browser
      const live = await liveFetchPromise;
      if (gate.aborted) return;
      if (live && 'error' in live) {
        gate.fulfilled.resolve();
        throw live.error;
      }
      const payload: FulfillPayload = live
        ? live.payload
        : {
            status: record.responseStatus ?? 200,
            headers: record.responseHeaders ?? {},
            body: record.responseBody ?? '',
            ...(record.errorText && record.responseStatus === undefined
              ? { errorText: record.errorText }
              : {}),
          };

      try {
        await deliver(payload);
      } finally {
        this.deliveryOrder.push(record.id);
        gate.fulfilled.resolve();
        this.emit({ type: 'request-fulfilled', requestId: record.id });
      }
    })();

    this.activeInFlightPromises.add(runPromise);
    try {
      await runPromise;
    } finally {
      this.activeInFlightPromises.delete(runPromise);
    }
  }

  /**
   * Notifies the coordinator that a request was aborted by the page (e.g., via AbortController)
   * so downstream barriers immediately unblock without deadlock.
   */
  markAborted(requestId: string): void {
    const gate = this.gates.get(requestId);
    if (!gate || gate.aborted) return;
    gate.aborted = true;
    gate.inFlight.resolve();
    gate.fulfilled.resolve();
    this.emit({ type: 'request-aborted', requestId });
  }

  /**
   * Waits for all currently intercepted in-flight requests to finish delivering their responses.
   */
  async waitForAllInFlightToSettle(timeoutMs = this.maxWaitMs): Promise<void> {
    if (this.activeInFlightPromises.size === 0) return;
    // Route handlers report failures to the replay oracle. Still drain other live responses.
    const all = Promise.allSettled(Array.from(this.activeInFlightPromises)).then(() => undefined);
    if ((await waitWithTimeout(all, timeoutMs)) === 'timeout') {
      this.warnings.push('Timed out waiting for in-flight responses to settle');
    }
  }

  /**
   * Unblocks every pending gate cleanly on teardown or cancellation.
   */
  releaseAll(): void {
    this.releasedAll = true;
    for (const gate of this.gates.values()) {
      gate.inFlight.resolve();
      gate.fulfilled.resolve();
    }
  }

  getDeliveryOrder(): string[] {
    return this.deliveryOrder.slice();
  }

  getWarnings(): string[] {
    return this.warnings.slice();
  }
}
