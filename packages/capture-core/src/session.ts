import {
  PrivacySanitizer,
  type PrivacySanitizerOptions,
  type SanitizeBundleResult,
} from '@rebug/privacy';
import {
  REBUG_SCHEMA_VERSION,
  buildCausalGraph,
  packRebugBundleFast,
  type BugOracle,
  type CookieRecord,
  type RebugBundle,
} from '@rebug/protocol/lite';
import {
  EpochRingBuffer,
  type EpochRingBufferOptions,
} from './buffer/epoch-ring-buffer.js';
import { LogicalClock, type ClockSource } from './clock.js';
import {
  captureEnvironmentSnapshot,
  installDomListener,
} from './dom/listener.js';
import { installDiagnosticsHook } from './hooks/diagnostics.js';
import { installNavigationHook } from './hooks/navigation.js';
import { installFetchHook, installXhrHook } from './hooks/network.js';

export interface CaptureSessionOptions {
  capturedBy?: 'extension' | 'sdk' | 'cli';
  toolVersion?: string;
  buffer?: EpochRingBufferOptions;
  privacy?: PrivacySanitizerOptions;
  maxBodyBytes?: number;
  ignoreUrlPattern?: RegExp;
  clockSource?: ClockSource;
  targetWindow?: Window & typeof globalThis;
  targetDocument?: Document;
  extraCookiesProvider?: () => CookieRecord[];
}

export interface ExportArchiveResult extends SanitizeBundleResult {
  bytes: Uint8Array;
}

/**
 * High-level browser capture session combining LogicalClock, EpochRingBuffer,
 * DOM listeners, Main-World network/diagnostics/navigation hooks, privacy sanitization,
 * and .rebug ZIP export. Shared by both @rebug/extension and @rebug/sdk.
 */
export class CaptureSession {
  readonly clock: LogicalClock;
  readonly buffer: EpochRingBuffer;

  private readonly capturedBy: 'extension' | 'sdk' | 'cli';
  private readonly toolVersion: string;
  private readonly privacyOptions: PrivacySanitizerOptions;
  private readonly maxBodyBytes?: number;
  private readonly ignoreUrlPattern?: RegExp;
  private readonly targetWindow: (Window & typeof globalThis) | undefined;
  private readonly targetDocument: Document | undefined;
  private readonly extraCookiesProvider?: () => CookieRecord[];

  private unsubscribers: Array<() => void> = [];
  private running = false;
  private paused = false;
  private explicitOracle: BugOracle | null = null;
  private readonly screenshots = new Map<string, Uint8Array>();

  constructor(options: CaptureSessionOptions = {}) {
    this.clock = new LogicalClock(options.clockSource);
    this.buffer = new EpochRingBuffer(options.buffer);
    this.capturedBy = options.capturedBy ?? 'sdk';
    this.toolVersion = options.toolVersion ?? '1.0.0';
    this.privacyOptions = options.privacy ?? {};
    this.maxBodyBytes = options.maxBodyBytes;
    this.ignoreUrlPattern = options.ignoreUrlPattern;
    this.targetWindow = options.targetWindow ?? (typeof window !== 'undefined' ? window : undefined);
    this.targetDocument =
      options.targetDocument ?? (typeof document !== 'undefined' ? document : undefined);
    this.extraCookiesProvider = options.extraCookiesProvider;
  }

  private createCheckpoint = () => {
    if (!this.targetWindow || !this.targetDocument) {
      return {
        id: this.clock.nextId('chk'),
        baseSeq: this.clock.currentSeq(),
        url: 'about:blank',
        viewport: { width: 1280, height: 720 },
        userAgent: 'Unknown',
        locale: 'en-US',
        timezone: 'UTC',
        localStorage: {},
        sessionStorage: {},
        cookies: [],
      };
    }
    const extraCookies = this.extraCookiesProvider ? this.extraCookiesProvider() : [];
    return captureEnvironmentSnapshot(
      this.clock,
      this.targetWindow,
      this.targetDocument,
      extraCookies,
    );
  };

  start(): void {
    if (this.running) return;
    this.running = true;
    this.paused = false;

    this.buffer.startNewEpoch(this.createCheckpoint(), this.clock.perfNow());

    const win = this.targetWindow;
    const doc = this.targetDocument;

    if (win && doc) {
      this.unsubscribers.push(
        installDomListener(
          this.clock,
          (act) => {
            if (!this.paused) this.buffer.pushAction(act, this.createCheckpoint);
          },
          { targetWindow: win, targetDocument: doc },
        ),
      );
      this.unsubscribers.push(
        installNavigationHook(
          this.clock,
          (nav) => {
            if (!this.paused) this.buffer.pushAction(nav, this.createCheckpoint);
          },
          { targetWindow: win },
        ),
      );
      this.unsubscribers.push(
        installDiagnosticsHook(
          this.clock,
          (diag) => {
            if (!this.paused) this.buffer.pushDiagnostic(diag, this.createCheckpoint);
          },
          { targetWindow: win },
        ),
      );
    }

    this.unsubscribers.push(
      installFetchHook(
        this.clock,
        (evt) => {
          if (!this.paused) this.buffer.handleNetworkEvent(evt, this.createCheckpoint);
        },
        {
          targetGlobal: win,
          maxBodyBytes: this.maxBodyBytes,
          ignoreUrlPattern: this.ignoreUrlPattern,
        },
      ),
    );

    this.unsubscribers.push(
      installXhrHook(
        this.clock,
        (evt) => {
          if (!this.paused) this.buffer.handleNetworkEvent(evt, this.createCheckpoint);
        },
        {
          targetGlobal: win,
          targetXhr: win?.XMLHttpRequest,
          maxBodyBytes: this.maxBodyBytes,
          ignoreUrlPattern: this.ignoreUrlPattern,
        },
      ),
    );
  }

  pause(): void {
    this.paused = true;
  }

  resume(): void {
    this.paused = false;
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.paused = false;
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
  }

  setOracle(oracle: BugOracle): void {
    this.explicitOracle = oracle;
  }

  addScreenshot(name: string, bytes: Uint8Array): void {
    this.screenshots.set(name, new Uint8Array(bytes));
  }

  getStats() {
    const data = this.buffer.getSnapshotData();
    return {
      running: this.running,
      paused: this.paused,
      actionCount: data.actions.length,
      networkCount: data.network.length,
      diagnosticCount: data.diagnostics.length,
      epochCount: data.epochCount,
      inFlightCount: data.inFlightCount,
    };
  }

  private inferDefaultOracle(data: ReturnType<EpochRingBuffer['getSnapshotData']>): BugOracle {
    if (this.explicitOracle) return this.explicitOracle;

    // 1. Latest uncaught JS error or unhandled rejection
    for (let i = data.diagnostics.length - 1; i >= 0; i--) {
      const diag = data.diagnostics[i]!;
      if (diag.kind === 'js-error' || diag.kind === 'unhandled-rejection') {
        return {
          kind: 'js-error',
          messagePattern: diag.message || 'Error',
        };
      }
    }

    // 2. Latest console.error
    for (let i = data.diagnostics.length - 1; i >= 0; i--) {
      const diag = data.diagnostics[i]!;
      if (diag.kind === 'console-error') {
        return {
          kind: 'console-error',
          pattern: diag.message || 'error',
        };
      }
    }

    // 3. Latest HTTP 5xx response
    for (let i = data.network.length - 1; i >= 0; i--) {
      const req = data.network[i]!;
      if (req.responseStatus !== undefined && req.responseStatus >= 500) {
        let pathname = req.url;
        try {
          pathname = new URL(req.url).pathname;
        } catch {
          // keep full url
        }
        return {
          kind: 'http-error',
          urlPattern: pathname,
          statusCodes: [req.responseStatus],
        };
      }
    }

    // 4. Fallback console-error sentinel
    return {
      kind: 'console-error',
      pattern: 'ReBug manual report',
    };
  }

  buildRawBundle(options: { title?: string; oracle?: BugOracle } = {}): RebugBundle {
    const data = this.buffer.getSnapshotData();
    const snapshot = data.snapshot ?? this.createCheckpoint();
    const checkpoints = data.checkpoints.length > 0 ? data.checkpoints : [snapshot];
    const causalGraph = buildCausalGraph(data.actions, data.network);
    const oracle = options.oracle ?? this.inferDefaultOracle(data);

    let siteOrigin = 'http://localhost';
    try {
      siteOrigin = new URL(snapshot.url).origin;
    } catch {
      // keep fallback
    }

    const inversionCount = causalGraph.responseOrderEdges.filter((e) => e.isInversion).length;
    const screenshotsRecord: Record<string, Uint8Array> = {};
    for (const [k, v] of this.screenshots.entries()) {
      screenshotsRecord[k] = v;
    }

    return {
      manifest: {
        schemaVersion: REBUG_SCHEMA_VERSION,
        bundleId: `bnd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        ...(options.title ? { title: options.title } : {}),
        createdAt: new Date().toISOString(),
        capturedBy: this.capturedBy,
        toolVersion: this.toolVersion,
        siteOrigin,
        actionCount: data.actions.length,
        networkCount: data.network.length,
        diagnosticCount: data.diagnostics.length,
        inversionCount,
        sanitized: false,
        warnings: [],
      },
      snapshot,
      checkpoints,
      actions: data.actions,
      network: data.network,
      diagnostics: data.diagnostics,
      causalGraph,
      oracle,
      privacyReport: {
        sanitized: false,
        pseudonymized: false,
        totalReplacements: 0,
        hitsByCategory: {},
        hits: [],
      },
      blobs: {},
      screenshots: screenshotsRecord,
    };
  }

  exportSanitizedBundle(
    options: { title?: string; oracle?: BugOracle; privacy?: PrivacySanitizerOptions } = {},
  ): SanitizeBundleResult {
    const raw = this.buildRawBundle(options);
    const sanitizer = new PrivacySanitizer({
      ...this.privacyOptions,
      ...options.privacy,
    });
    return sanitizer.sanitizeBundle(raw);
  }

  async exportArchive(
    options: { title?: string; oracle?: BugOracle; privacy?: PrivacySanitizerOptions } = {},
  ): Promise<ExportArchiveResult> {
    const sanitized = this.exportSanitizedBundle(options);
    const bytes = await packRebugBundleFast(sanitized.bundle);
    return {
      ...sanitized,
      bytes,
    };
  }
}
