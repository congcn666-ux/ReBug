import type { Browser } from 'playwright';
import type { OracleStatus } from '@rebug/protocol';
import {
  launchReplayBrowser,
  type BrowserChannelPreference,
} from '../replay/browser.js';

export interface ProbePoolOptions {
  /** Max concurrent probes running simultaneously. Default: 4 */
  concurrency?: number;
  /** Optional cap on total non-cached probe executions */
  maxProbes?: number;
  /** Optional wall-clock time budget in ms. Default: 180_000 (3 minutes) */
  maxTimeMs?: number;
  /** External cancellation signal */
  signal?: AbortSignal;
}

export interface FirstHitResult<T> {
  hit: T | null;
  budgetExhausted: boolean;
  cancelled: boolean;
}

export interface ProbePoolStats {
  probesUsed: number;
  cacheHits: number;
  elapsedMs: number;
  budgetExhausted: boolean;
}

/**
 * Concurrency-bounded parallel probe pool with Early Cancellation,
 * subsequence memoization cache, and probe-count / wall-clock budget controls.
 */
export class ProbePool {
  readonly concurrency: number;
  readonly maxProbes: number;
  readonly maxTimeMs: number;
  private readonly externalSignal?: AbortSignal;

  private readonly cache = new Map<string, OracleStatus>();
  private readonly startedAt = Date.now();
  private probesUsed = 0;
  private cacheHits = 0;

  constructor(options: ProbePoolOptions = {}) {
    this.concurrency = Math.max(1, Math.floor(options.concurrency ?? 4));
    this.maxProbes = options.maxProbes ?? Number.POSITIVE_INFINITY;
    this.maxTimeMs = options.maxTimeMs ?? 180_000;
    this.externalSignal = options.signal;
  }

  isCancelled(): boolean {
    return Boolean(this.externalSignal?.aborted);
  }

  isBudgetExhausted(): boolean {
    if (this.probesUsed >= this.maxProbes) return true;
    if (Date.now() - this.startedAt >= this.maxTimeMs) return true;
    return false;
  }

  getStats(): ProbePoolStats {
    return {
      probesUsed: this.probesUsed,
      cacheHits: this.cacheHits,
      elapsedMs: Date.now() - this.startedAt,
      budgetExhausted: this.isBudgetExhausted(),
    };
  }

  getCached(key: string): OracleStatus | undefined {
    return this.cache.get(key);
  }

  setCached(key: string, status: OracleStatus): void {
    this.cache.set(key, status);
  }

  /**
   * Evaluates a single candidate with memoization and budget enforcement.
   */
  async evaluateOne<T>(
    candidate: T,
    key: string,
    evaluator: (candidate: T, signal: AbortSignal) => Promise<OracleStatus>,
    batchSignal?: AbortSignal,
  ): Promise<OracleStatus | null> {
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      this.cacheHits += 1;
      return cached;
    }

    if (this.isCancelled() || batchSignal?.aborted || this.isBudgetExhausted()) {
      return null;
    }

    this.probesUsed += 1;
    const localController = new AbortController();
    const abortLocal = () => localController.abort();
    this.externalSignal?.addEventListener('abort', abortLocal, { once: true });
    batchSignal?.addEventListener('abort', abortLocal, { once: true });

    try {
      const status = await evaluator(candidate, localController.signal);
      if (!localController.signal.aborted) {
        this.cache.set(key, status);
      }
      return status;
    } finally {
      this.externalSignal?.removeEventListener('abort', abortLocal);
      batchSignal?.removeEventListener('abort', abortLocal);
    }
  }

  /**
   * Evaluates candidates in parallel up to `concurrency`.
   * The instant any candidate returns `targetStatus`, triggers Early Cancellation
   * on all sibling in-flight probes and returns that hit.
   */
  async runFirstHit<T>(
    candidates: readonly T[],
    keyFn: (candidate: T) => string,
    evaluator: (candidate: T, signal: AbortSignal) => Promise<OracleStatus>,
    targetStatus: OracleStatus = 'REPRODUCED',
  ): Promise<FirstHitResult<T>> {
    if (candidates.length === 0) {
      return {
        hit: null,
        budgetExhausted: this.isBudgetExhausted(),
        cancelled: this.isCancelled(),
      };
    }

    // Fast path: check cache across all candidates before spinning up any browser probe!
    for (const cand of candidates) {
      const key = keyFn(cand);
      const cached = this.cache.get(key);
      if (cached === targetStatus) {
        this.cacheHits += 1;
        return { hit: cand, budgetExhausted: false, cancelled: false };
      }
    }

    const batchController = new AbortController();
    let nextIndex = 0;
    let foundHit: T | null = null;

    const worker = async () => {
      while (true) {
        if (foundHit !== null || batchController.signal.aborted || this.isCancelled() || this.isBudgetExhausted()) {
          return;
        }
        const idx = nextIndex++;
        if (idx >= candidates.length) return;

        const cand = candidates[idx]!;
        const key = keyFn(cand);
        const status = await this.evaluateOne(cand, key, evaluator, batchController.signal);

        if (status === targetStatus && foundHit === null) {
          foundHit = cand;
          batchController.abort(); // Early Cancellation for all sibling workers!
          return;
        }
      }
    };

    const workerCount = Math.min(this.concurrency, candidates.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    return {
      hit: foundHit,
      budgetExhausted: foundHit === null && this.isBudgetExhausted(),
      cancelled: foundHit === null && this.isCancelled(),
    };
  }
}

export interface PlaywrightWorkerPoolOptions extends ProbePoolOptions {
  browser?: Browser;
  headless?: boolean;
  channel?: BrowserChannelPreference;
  executablePath?: string;
}

/**
 * Combines a single reused Playwright Browser process with a ProbePool
 * so Delta Debugging probes share one Chromium binary while running in isolated BrowserContexts.
 */
export class PlaywrightWorkerPool {
  readonly pool: ProbePool;
  private browser: Browser | null;
  private ownsBrowser = false;
  private readonly launchOpts: {
    headless: boolean;
    channel: BrowserChannelPreference;
    executablePath?: string;
  };

  constructor(options: PlaywrightWorkerPoolOptions = {}) {
    this.pool = new ProbePool(options);
    this.browser = options.browser ?? null;
    this.launchOpts = {
      headless: options.headless ?? true,
      channel: options.channel ?? 'auto',
      executablePath: options.executablePath,
    };
  }

  async getBrowser(): Promise<Browser> {
    if (this.browser) return this.browser;
    const launched = await launchReplayBrowser(this.launchOpts);
    this.browser = launched.browser;
    this.ownsBrowser = true;
    return this.browser;
  }

  async dispose(): Promise<void> {
    if (this.ownsBrowser && this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = null;
      this.ownsBrowser = false;
    }
  }
}
