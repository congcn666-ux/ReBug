import { EpochRingBuffer } from '@rebug/capture-core';
import {
  PrivacySanitizer,
  type PrivacySanitizerOptions,
  type SanitizeBundleResult,
} from '@rebug/privacy';
import {
  REBUG_SCHEMA_VERSION,
  buildCausalGraph,
  packRebugBundle,
  type BugOracle,
  type CookieRecord,
  type DiagnosticEvent,
  type EnvironmentSnapshot,
  type RebugBundle,
} from '@rebug/protocol';
import type { BridgeToBgMessage, TabStatusSummary } from './messages.js';
import { orderRecording } from './timeline.js';

function isErrorDiagnostic({ kind }: DiagnosticEvent) {
  return kind === 'js-error' || kind === 'unhandled-rejection' || kind === 'console-error';
}

interface ExportOptions {
  title?: string;
  privacy?: PrivacySanitizerOptions;
  screenshotKey?: string;
}

interface TabSessionState {
  screenshotKey: string | null;
  tabId: number;
  documentKey?: string;
  revision: number;
  captureToken: object;
  recording: boolean;
  windowMs: number;
  buffer: EpochRingBuffer;
  oracle: BugOracle | null;
  screenshots: Map<string, Uint8Array>;
  extraCookies: CookieRecord[];
  latestCheckpoint: EnvironmentSnapshot | null;
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function dataUrlToUint8Array(dataUrl: string): Uint8Array | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const base64 = dataUrl.slice(commaIdx + 1);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Pure TypeScript per-tab recording buffer manager used by the MV3 Background Service Worker.
 * Isolated from browser.* APIs so it can be thoroughly unit-tested in Node/Vitest.
 */
export class TabSessionManager {
  private readonly tabs = new Map<number, TabSessionState>();
  private readonly defaultWindowMs: number;

  constructor(defaultWindowMs = 60_000) {
    this.defaultWindowMs = defaultWindowMs;
  }

  private getOrCreate(tabId: number): TabSessionState {
    let state = this.tabs.get(tabId);
    if (!state) {
      state = {
        tabId,
        captureToken: {},
        revision: 0,
        recording: true,
        windowMs: this.defaultWindowMs,
        buffer: new EpochRingBuffer({ windowMs: this.defaultWindowMs }),
        oracle: null,
        screenshots: new Map(),
        screenshotKey: null,
        extraCookies: [],
        latestCheckpoint: null,
      };
      this.tabs.set(tabId, state);
    }
    return state;
  }

  setRecording(tabId: number, recording: boolean): void {
    const state = this.getOrCreate(tabId);
    if (state.recording === recording) return;
    state.revision++;
    state.captureToken = {};
    if (!recording) state.buffer.discardPendingRequests();
    state.recording = recording;
  }

  // Async screenshot and cookie reads must belong to the same uninterrupted capture.
  captureToken(tabId: number): object | undefined {
    const state = this.tabs.get(tabId);
    return state?.recording ? state.captureToken : undefined;
  }

  documentKey(tabId: number): string | undefined {
    return this.tabs.get(tabId)?.documentKey;
  }

  revision(tabId: number): number {
    return this.tabs.get(tabId)?.revision ?? 0;
  }

  errorCount(tabId: number): number {
    return this.tabs.get(tabId)?.buffer.countDiagnostics(isErrorDiagnostic) ?? 0;
  }

  beginDocument(tabId: number, documentKey: string): boolean {
    const previous = this.tabs.get(tabId);
    if (previous?.documentKey === documentKey) return false;
    const windowMs = previous?.windowMs ?? this.defaultWindowMs;
    this.tabs.delete(tabId);
    const state = this.getOrCreate(tabId);
    state.documentKey = documentKey;
    state.recording = previous?.recording ?? true;
    state.windowMs = windowMs;
    state.buffer = new EpochRingBuffer({ windowMs });
    return true;
  }

  setWindowMs(tabId: number, windowMs: number): void {
    if (!Number.isFinite(windowMs)) return;
    const clamped = Math.max(15_000, Math.min(300_000, windowMs));
    const state = this.getOrCreate(tabId);
    state.buffer.setWindowMs(clamped);
    state.revision++;
    state.windowMs = clamped;
  }

  setExtraCookies(tabId: number, cookies: CookieRecord[]): void {
    const state = this.getOrCreate(tabId);
    state.extraCookies = cookies;
  }

  setOracle(tabId: number, oracle: BugOracle): void {
    const state = this.getOrCreate(tabId);
    state.revision++;
    state.oracle = oracle;
  }

  addScreenshot(tabId: number, name: string, bytes: Uint8Array): void {
    const state = this.getOrCreate(tabId);
    state.revision++;
    state.screenshotKey = crypto.randomUUID();
    state.screenshots.set(name, new Uint8Array(bytes));
  }

  clearTab(tabId: number): void {
    const state = this.getOrCreate(tabId);
    state.captureToken = {};
    state.revision++;
    state.buffer.clear();
    state.oracle = null;
    state.screenshots.clear();
    state.screenshotKey = null;
    state.latestCheckpoint = null;
    state.extraCookies = [];
  }

  removeTab(tabId: number): void {
    this.tabs.delete(tabId);
  }

  /**
   * Ingests a message streamed from a tab's isolated bridge content script.
   * Returns `{ isError: true }` when an error diagnostic arrives so background can snap screenshot/badge.
   */
  ingestMessage(tabId: number, msg: BridgeToBgMessage): { isError: boolean } {
    const state = this.getOrCreate(tabId);
    if (!state.recording) return { isError: false };

    state.revision++;
    if (msg.type === 'oracle-picked') {
      state.oracle = msg.oracle;
      if (msg.screenshotDataUrl) {
        const bytes = dataUrlToUint8Array(msg.screenshotDataUrl);
        if (bytes) this.addScreenshot(tabId, 'failure.png', bytes);
      }
      return { isError: false };
    }

    if (msg.type === 'checkpoint') {
      state.latestCheckpoint = msg.snapshot;
      state.buffer.startNewEpoch(msg.snapshot, msg.perfTime);
      return { isError: false };
    }

    const fallbackCheckpoint = () =>
      state.latestCheckpoint ?? {
        id: `chk_auto_${Date.now()}`,
        baseSeq: 0,
        url: 'about:blank',
        viewport: { width: 1280, height: 720 },
        userAgent: 'Unknown',
        locale: 'en-US',
        timezone: 'UTC',
        localStorage: {},
        sessionStorage: {},
        cookies: [],
      };

    if (msg.type === 'action') {
      if (msg.snapshot) state.latestCheckpoint = msg.snapshot;
      state.buffer.pushAction(msg.action, () => msg.snapshot ?? fallbackCheckpoint());
      return { isError: false };
    }

    if (msg.type === 'net') {
      state.buffer.handleNetworkEvent(msg.event, fallbackCheckpoint);
      return { isError: false };
    }

    if (msg.type === 'diag') {
      state.buffer.pushDiagnostic(msg.event, fallbackCheckpoint);
      return { isError: isErrorDiagnostic(msg.event) };
    }

    return { isError: false };
  }

  getStatus(tabId: number): TabStatusSummary {
    const state = this.getOrCreate(tabId);
    const data = orderRecording(state.buffer.getSnapshotData());
    return {
      tabId,
      documentKey: state.documentKey ?? '',
      revision: state.revision,
      screenshotKey: state.screenshotKey,
      recording: state.recording,
      windowMs: state.windowMs,
      actionCount: data.actions.length,
      networkCount: data.network.length,
      diagnosticCount: data.diagnostics.length,
      errorCount: data.diagnostics.filter(isErrorDiagnostic).length,
      epochCount: data.epochCount,
      inFlightCount: data.inFlightCount,
      oracle: state.oracle,
      recentDiagnostics: data.diagnostics.slice(-10).map(({ seq, kind }) => ({ seq, kind })),
      recentActions: data.actions.slice(-20).map(({ seq, type }) => ({ seq, type })),
    };
  }

  private mergeCookiesIntoSnapshot(
    snap: EnvironmentSnapshot,
    extraCookies: CookieRecord[],
  ): EnvironmentSnapshot {
    if (extraCookies.length === 0) return snap;
    const map = new Map<string, CookieRecord>();
    for (const c of snap.cookies) map.set(`${c.domain}|${c.path}|${c.name}`, c);
    for (const c of extraCookies) map.set(`${c.domain}|${c.path}|${c.name}`, c);
    return { ...snap, cookies: Array.from(map.values()) };
  }

  private inferOracle(state: TabSessionState, data: ReturnType<typeof orderRecording>): BugOracle {
    if (state.oracle) return state.oracle;
    for (let i = data.diagnostics.length - 1; i >= 0; i--) {
      const d = data.diagnostics[i]!;
      if (d.kind === 'js-error' || d.kind === 'unhandled-rejection') {
        return { kind: 'js-error', messagePattern: d.message || 'Error' };
      }
    }
    for (let i = data.diagnostics.length - 1; i >= 0; i--) {
      const d = data.diagnostics[i]!;
      if (d.kind === 'console-error') {
        return { kind: 'console-error', pattern: d.message || 'error' };
      }
    }
    for (let i = data.network.length - 1; i >= 0; i--) {
      const r = data.network[i]!;
      if (r.responseStatus !== undefined && r.responseStatus >= 500) {
        let urlPattern = r.url;
        try {
          urlPattern = new URL(r.url).pathname;
        } catch {
          // keep full url
        }
        return { kind: 'http-error', urlPattern, statusCodes: [r.responseStatus] };
      }
    }
    return { kind: 'console-error', pattern: 'ReBug manual report' };
  }

  buildSanitizedBundle(tabId: number, options: ExportOptions = {}): SanitizeBundleResult {
    const state = this.getOrCreate(tabId);
    const data = orderRecording(state.buffer.getSnapshotData());
    const baseSnapshot = this.mergeCookiesIntoSnapshot(
      data.snapshot ??
        state.latestCheckpoint ?? {
          id: 'chk_empty',
          baseSeq: 0,
          url: 'about:blank',
          viewport: { width: 1280, height: 720 },
          userAgent: 'Unknown',
          locale: 'en-US',
          timezone: 'UTC',
          localStorage: {},
          sessionStorage: {},
          cookies: [],
        },
      state.extraCookies,
    );
    const checkpoints =
      data.checkpoints.length > 0
        ? data.checkpoints.map((cp) => this.mergeCookiesIntoSnapshot(cp, state.extraCookies))
        : [baseSnapshot];

    const causalGraph = buildCausalGraph(data.actions, data.network);
    const oracle = this.inferOracle(state, data);
    const inversionCount = causalGraph.responseOrderEdges.filter((e) => e.isInversion).length;

    let siteOrigin = 'http://localhost';
    try {
      siteOrigin = new URL(baseSnapshot.url).origin;
    } catch {
      // keep fallback
    }

    const screenshots: Record<string, Uint8Array> = {};
    // Text redaction cannot inspect pixels. Explicit consent applies to one image only.
    if (options.screenshotKey && options.screenshotKey === state.screenshotKey) {
      for (const [k, v] of state.screenshots) screenshots[k] = v;
    }

    const rawBundle: RebugBundle = {
      manifest: {
        schemaVersion: REBUG_SCHEMA_VERSION,
        bundleId: `bnd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        ...(options.title ? { title: options.title } : {}),
        createdAt: new Date().toISOString(),
        capturedBy: 'extension',
        toolVersion: '1.2.0',
        siteOrigin,
        actionCount: data.actions.length,
        networkCount: data.network.length,
        diagnosticCount: data.diagnostics.length,
        inversionCount,
        sanitized: false,
        warnings: [],
      },
      snapshot: baseSnapshot,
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
      screenshots,
    };

    const sanitizer = new PrivacySanitizer(options.privacy);
    return sanitizer.sanitizeBundle(rawBundle);
  }

  async exportArchive(tabId: number, options: ExportOptions = {}) {
    const sanitized = this.buildSanitizedBundle(tabId, options);
    const bytes = await packRebugBundle(sanitized.bundle);
    const slug = (sanitized.bundle.manifest.title || sanitized.bundle.manifest.bundleId)
      .toLowerCase()
      .replace(/[^a-z0-9_\p{Script=Han}-]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    const filename = `${slug || 'rebug-report'}.rebug`;
    return {
      filename,
      bytes,
      base64: uint8ArrayToBase64(bytes),
      report: sanitized.report,
      bundle: sanitized.bundle,
    };
  }
}
