import {
  CaptureSession,
  type CaptureSessionOptions,
  type ExportArchiveResult,
} from '@rebug/capture-core';
import type { PrivacySanitizerOptions } from '@rebug/privacy';
import type { BugOracle, PrivacyReport } from '@rebug/protocol';
import { mountFloatingWidget, type SdkLocale } from './widget.js';

export interface ReBugSdkConfig {
  /** Sliding buffer window in ms. Default: 60_000 */
  windowMs?: number;
  /** Maximum retained events. Default: 800 */
  maxEvents?: number;
  /** Maximum captured network body size in bytes. Default: 256KB */
  maxBodyBytes?: number;
  /** Optional URL regex excluded from network capture */
  ignoreUrlPattern?: RegExp;
  /** Local privacy sanitization options */
  privacy?: PrivacySanitizerOptions;
  /** Mount Shadow DOM floating "Report Bug" widget. Default: true */
  showWidget?: boolean;
  widgetPosition?: 'bottom-right' | 'bottom-left';
  widgetLabel?: string;
  /** Widget UI language: 'auto' (follow browser), 'en', or 'zh-CN'. Default: 'auto' */
  locale?: SdkLocale;
  /** Custom export handler (overrides automatic browser file download) */
  onExport?: (blob: Blob, summary: { filename: string; report: PrivacyReport }) => void | Promise<void>;
  /** Advanced testing overrides */
  targetWindow?: Window & typeof globalThis;
  targetDocument?: Document;
}

export interface CaptureReportOptions {
  title?: string;
  oracle?: BugOracle;
  privacy?: PrivacySanitizerOptions;
}

export interface ReBugSdkHandle {
  session: CaptureSession;
  captureBugReport: (options?: CaptureReportOptions) => Promise<ExportArchiveResult>;
  setOracle: (oracle: BugOracle) => void;
  pause: () => void;
  resume: () => void;
  destroy: () => void;
}

let activeHandle: ReBugSdkHandle | null = null;

/**
 * Initializes ReBug embeddable capture SDK on the current page.
 * Calling `initReBug` again replaces the previous active session cleanly.
 */
export function initReBug(config: ReBugSdkConfig = {}): ReBugSdkHandle {
  if (activeHandle) {
    activeHandle.destroy();
  }

  const sessionOptions: CaptureSessionOptions = {
    capturedBy: 'sdk',
    toolVersion: '1.1.0',
    buffer: {
      ...(config.windowMs !== undefined ? { windowMs: config.windowMs } : {}),
      ...(config.maxEvents !== undefined ? { maxEvents: config.maxEvents } : {}),
    },
    privacy: config.privacy,
    maxBodyBytes: config.maxBodyBytes,
    ignoreUrlPattern: config.ignoreUrlPattern,
    targetWindow: config.targetWindow,
    targetDocument: config.targetDocument,
  };

  const session = new CaptureSession(sessionOptions);
  session.start();

  const shouldMountWidget = config.showWidget ?? true;
  let unmountWidget: (() => void) | null = null;
  const targetDoc = config.targetDocument ?? (typeof document !== 'undefined' ? document : undefined);
  const targetWin = config.targetWindow ?? (typeof window !== 'undefined' ? window : undefined);

  if (shouldMountWidget && targetDoc && targetWin) {
    unmountWidget = mountFloatingWidget({
      session,
      position: config.widgetPosition,
      buttonLabel: config.widgetLabel,
      locale: config.locale,
      privacy: config.privacy,
      onExport: config.onExport,
      targetDocument: targetDoc,
      targetWindow: targetWin,
    });
  }

  const handle: ReBugSdkHandle = {
    session,
    captureBugReport: (opts) => session.exportArchive(opts),
    setOracle: (oracle) => session.setOracle(oracle),
    pause: () => session.pause(),
    resume: () => session.resume(),
    destroy: () => {
      unmountWidget?.();
      unmountWidget = null;
      session.stop();
      if (activeHandle === handle) {
        activeHandle = null;
      }
    },
  };

  activeHandle = handle;
  return handle;
}

export async function captureBugReport(
  options: CaptureReportOptions = {},
): Promise<ExportArchiveResult> {
  if (!activeHandle) {
    throw new Error('ReBug SDK is not initialized. Call initReBug() first.');
  }
  return activeHandle.captureBugReport(options);
}

export function destroyReBug(): void {
  activeHandle?.destroy();
  activeHandle = null;
}

export function getActiveSession(): CaptureSession | null {
  return activeHandle?.session ?? null;
}

export type { ExportArchiveResult, BugOracle, PrivacyReport, PrivacySanitizerOptions, SdkLocale };
