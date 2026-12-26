import type {
  ActionEvent,
  DiagnosticEvent,
  EnvironmentSnapshot,
  NetworkRecord,
} from '@rebug/protocol';
import type { RawNetEvent, RawNetStartEvent } from '../hooks/network.js';

export interface EpochRingBufferOptions {
  /** Sliding time window retained in memory (ms). Default: 60_000 (60s) */
  windowMs?: number;
  /** Checkpoint epoch duration (ms). Default: 15_000 (15s) */
  epochDurationMs?: number;
  /** Maximum retained events across actions + network + diagnostics. Default: 800 */
  maxEvents?: number;
  /** Maximum total network body byte budget across retained epochs. Default: 30MB */
  maxBodyBytes?: number;
  /** Maximum age for an unresolved in-flight request before expiry (ms). Default: 30_000 */
  inFlightTimeoutMs?: number;
}

interface EpochSlot {
  checkpoint: EnvironmentSnapshot;
  createdPerfTime: number;
  actions: ActionEvent[];
  network: NetworkRecord[];
  diagnostics: DiagnosticEvent[];
  bodyBytes: number;
}

interface InFlightRequest extends RawNetStartEvent {
  bodyBytes: number;
}

export interface RingBufferSnapshotData {
  snapshot: EnvironmentSnapshot | null;
  checkpoints: EnvironmentSnapshot[];
  actions: ActionEvent[];
  network: NetworkRecord[];
  diagnostics: DiagnosticEvent[];
  inFlightCount: number;
  epochCount: number;
}

function estimateStringBytes(str: string | undefined): number {
  if (!str) return 0;
  return str.length * 2;
}

/**
 * Sliding-window ring buffer partitioned into Epoch Checkpoints.
 * Guarantees that when older epochs are evicted, the remaining window always starts
 * from a self-consistent EnvironmentSnapshot Checkpoint, while preserving cross-window
 * in-flight network requests until completion or timeout.
 */
export class EpochRingBuffer {
  private windowMs: number;
  private latestPerfTime = 0;
  private readonly epochDurationMs: number;
  private readonly maxEvents: number;
  private readonly maxBodyBytes: number;
  private readonly inFlightTimeoutMs: number;

  private epochs: EpochSlot[] = [];
  private readonly inFlight = new Map<string, InFlightRequest>();

  constructor(options: EpochRingBufferOptions = {}) {
    this.windowMs = options.windowMs ?? 60_000;
    this.epochDurationMs = options.epochDurationMs ?? 15_000;
    this.maxEvents = options.maxEvents ?? 800;
    this.maxBodyBytes = options.maxBodyBytes ?? 30 * 1024 * 1024;
    this.inFlightTimeoutMs = options.inFlightTimeoutMs ?? 30_000;
  }

  /** Resize in place: incomplete requests and retained checkpoint groups remain intact. */
  setWindowMs(windowMs: number): void {
    if (!Number.isFinite(windowMs) || windowMs <= 0) throw new RangeError('Invalid capture window');
    this.windowMs = windowMs;
    this.evictIfNeeded(this.latestPerfTime);
  }

  startNewEpoch(checkpoint: EnvironmentSnapshot, perfTime: number): void {
    this.epochs.push({
      checkpoint,
      createdPerfTime: perfTime,
      actions: [],
      network: [],
      diagnostics: [],
      bodyBytes: 0,
    });
    this.evictIfNeeded(perfTime);
  }

  private getOrCreateActiveEpoch(
    perfTime: number,
    createCheckpoint?: () => EnvironmentSnapshot,
  ): EpochSlot | null {
    const current = this.epochs[this.epochs.length - 1];
    if (!current) {
      if (!createCheckpoint) return null;
      this.startNewEpoch(createCheckpoint(), perfTime);
      return this.epochs[this.epochs.length - 1] ?? null;
    }

    if (
      createCheckpoint &&
      perfTime - current.createdPerfTime >= this.epochDurationMs
    ) {
      this.startNewEpoch(createCheckpoint(), perfTime);
      return this.epochs[this.epochs.length - 1] ?? null;
    }

    return current;
  }

  pushAction(action: ActionEvent, createCheckpoint?: () => EnvironmentSnapshot): void {
    if (action.type === 'navigate' && createCheckpoint) {
      this.startNewEpoch(createCheckpoint(), action.perfTime);
    }
    const slot = this.getOrCreateActiveEpoch(action.perfTime, createCheckpoint);
    if (!slot) return;

    const taggedAction: ActionEvent = {
      ...action,
      checkpointId: action.checkpointId ?? slot.checkpoint.id,
    };
    slot.actions.push(taggedAction);
    this.evictIfNeeded(action.perfTime);
  }

  pushDiagnostic(diag: DiagnosticEvent, createCheckpoint?: () => EnvironmentSnapshot): void {
    const slot = this.getOrCreateActiveEpoch(diag.perfTime, createCheckpoint);
    if (!slot) return;
    slot.diagnostics.push(diag);
    this.evictIfNeeded(diag.perfTime);
  }

  handleNetworkEvent(evt: RawNetEvent, createCheckpoint?: () => EnvironmentSnapshot): void {
    if (evt.kind === 'net-start') {
      this.inFlight.set(evt.id, {
        ...evt,
        bodyBytes: estimateStringBytes(evt.requestBody),
      });
      this.evictIfNeeded(evt.startPerfTime);
      return;
    }

    const started = this.inFlight.get(evt.id);
    if (!started) return;
    this.inFlight.delete(evt.id);

    const slot = this.getOrCreateActiveEpoch(evt.endPerfTime, createCheckpoint);
    if (!slot) return;

    const durationMs = Math.max(0, Number((evt.endPerfTime - started.startPerfTime).toFixed(3)));
    const record: NetworkRecord =
      evt.kind === 'net-end'
        ? {
            id: started.id,
            url: started.url,
            method: started.method,
            resourceType: started.resourceType,
            requestHeaders: started.requestHeaders,
            ...(started.requestBody !== undefined ? { requestBody: started.requestBody } : {}),
            responseStatus: evt.responseStatus,
            responseHeaders: evt.responseHeaders,
            ...(evt.responseBody !== undefined ? { responseBody: evt.responseBody } : {}),
            ...(evt.truncated ? { truncated: true } : {}),
            startSeq: started.startSeq,
            endSeq: evt.endSeq,
            startPerfTime: started.startPerfTime,
            endPerfTime: evt.endPerfTime,
            durationMs,
          }
        : {
            id: started.id,
            url: started.url,
            method: started.method,
            resourceType: started.resourceType,
            requestHeaders: started.requestHeaders,
            ...(started.requestBody !== undefined ? { requestBody: started.requestBody } : {}),
            errorText: evt.errorText,
            startSeq: started.startSeq,
            endSeq: evt.endSeq,
            startPerfTime: started.startPerfTime,
            endPerfTime: evt.endPerfTime,
            durationMs,
          };

    const extraBytes =
      started.bodyBytes + (evt.kind === 'net-end' ? estimateStringBytes(evt.responseBody) : 0);
    slot.network.push(record);
    slot.bodyBytes += extraBytes;
    this.evictIfNeeded(evt.endPerfTime);
  }

  private totalEventCount(): number {
    let total = 0;
    for (const ep of this.epochs) {
      total += ep.actions.length + ep.network.length + ep.diagnostics.length;
    }
    return total;
  }

  private totalBodyBytes(): number {
    let total = 0;
    for (const ep of this.epochs) {
      total += ep.bodyBytes;
    }
    return total;
  }

  private pruneExpiredInFlight(nowPerfTime: number): void {
    for (const [id, req] of this.inFlight.entries()) {
      if (nowPerfTime - req.startPerfTime > this.inFlightTimeoutMs) {
        this.inFlight.delete(id);
      }
    }
  }

  private evictIfNeeded(nowPerfTime: number): void {
    // Reading a response clone can finish out of order. Never move the window backwards.
    this.latestPerfTime = Math.max(this.latestPerfTime, nowPerfTime);
    nowPerfTime = this.latestPerfTime;
    this.pruneExpiredInFlight(nowPerfTime);

    // Always retain at least the active (latest) epoch
    while (this.epochs.length > 1) {
      const oldest = this.epochs[0]!;
      const next = this.epochs[1]!;
      // Evict oldest epoch if the NEXT epoch is still older than window boundary,
      // OR if oldest slot's entire span has fallen outside windowMs
      const expiredByTime = nowPerfTime - next.createdPerfTime >= this.windowMs;
      const exceedsEventBudget = this.totalEventCount() > this.maxEvents;
      const exceedsByteBudget = this.totalBodyBytes() > this.maxBodyBytes;

      if (expiredByTime || exceedsEventBudget || exceedsByteBudget) {
        // Only drop oldest; next epoch's checkpoint becomes the new consistent window baseline
        void oldest;
        this.epochs.shift();
      } else {
        break;
      }
    }
  }

  getSnapshotData(): RingBufferSnapshotData {
    const first = this.epochs[0];
    const checkpoints = this.epochs.map((ep) => ep.checkpoint);
    const actions: ActionEvent[] = [];
    const network: NetworkRecord[] = [];
    const diagnostics: DiagnosticEvent[] = [];

    for (const ep of this.epochs) {
      actions.push(...ep.actions);
      network.push(...ep.network);
      diagnostics.push(...ep.diagnostics);
    }

    actions.sort((a, b) => a.seq - b.seq);
    network.sort((a, b) => a.startSeq - b.startSeq);
    diagnostics.sort((a, b) => a.seq - b.seq);

    return {
      snapshot: first ? first.checkpoint : null,
      checkpoints,
      actions,
      network,
      diagnostics,
      inFlightCount: this.inFlight.size,
      epochCount: this.epochs.length,
    };
  }

  discardPendingRequests(): void {
    this.inFlight.clear();
  }

  countDiagnostics(matches: (diagnostic: DiagnosticEvent) => boolean): number {
    let count = 0;
    for (const epoch of this.epochs) {
      for (const diagnostic of epoch.diagnostics) if (matches(diagnostic)) count++;
    }
    return count;
  }

  clear(): void {
    this.latestPerfTime = 0;
    this.epochs = [];
    this.inFlight.clear();
  }
}
