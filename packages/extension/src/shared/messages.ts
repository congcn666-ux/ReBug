import type { RawNetEvent } from '@rebug/capture-core';
import type { PrivacySanitizerOptions, SanitizePreviewDiff } from '@rebug/privacy';
import type {
  ActionEvent,
  BugOracle,
  DiagnosticEvent,
  EnvironmentSnapshot,
  PrivacyReport,
} from '@rebug/protocol';

export const REBUG_MSG_SOURCE = 'rebug-main-world' as const;
export const REBUG_PORT_NAME = 'rebug-capture' as const;

export type MainWorldPayload =
  | { kind: 'handshake' }
  | { kind: 'net'; event: RawNetEvent }
  | { kind: 'diag'; event: DiagnosticEvent }
  | { kind: 'nav'; event: ActionEvent };

export interface MainToBridgeMessage {
  source: typeof REBUG_MSG_SOURCE;
  nonce: string;
  payload: MainWorldPayload;
}

export type BridgeToBgMessage =
  | { type: 'checkpoint'; snapshot: EnvironmentSnapshot; perfTime: number }
  | { type: 'action'; action: ActionEvent; snapshot?: EnvironmentSnapshot }
  | { type: 'net'; event: RawNetEvent }
  | { type: 'diag'; event: DiagnosticEvent }
  | { type: 'oracle-picked'; oracle: BugOracle; screenshotDataUrl?: string };

export type UiToBgRequest =
  | { type: 'get-status'; tabId: number }
  | { type: 'set-recording'; tabId: number; recording: boolean }
  | { type: 'set-window-ms'; tabId: number; windowMs: number }
  | { type: 'clear-buffer'; tabId: number }
  | { type: 'set-oracle'; tabId: number; oracle: BugOracle }
  | { type: 'preview-privacy'; tabId: number; title?: string; privacy?: PrivacySanitizerOptions }
  | {
      type: 'export-bundle';
      tabId: number;
      screenshotKey?: string;
      title?: string;
      privacy?: PrivacySanitizerOptions;
    }
  | { type: 'start-picker'; tabId: number; locale: import('./i18n.js').ExtLocale };

export type RecorderRequest =
  | Extract<UiToBgRequest, { type: 'get-status' }>
  | (Exclude<UiToBgRequest, { type: 'get-status' }> & { documentKey: string });

export interface RecorderFailure {
  ok: false;
  code: 'unavailable' | 'changed' | 'failed';
}

export interface TabStatusSummary {
  documentKey: string;
  revision: number;
  screenshotKey: string | null;
  tabId: number;
  recording: boolean;
  windowMs: number;
  actionCount: number;
  networkCount: number;
  diagnosticCount: number;
  errorCount: number;
  epochCount: number;
  inFlightCount: number;
  oracle: BugOracle | null;
  recentDiagnostics: Pick<DiagnosticEvent, 'seq' | 'kind'>[];
  recentActions: Pick<ActionEvent, 'seq' | 'type'>[];
}

export interface PrivacyPreviewResponse {
  revision: number;
  ok: true;
  report: PrivacyReport;
  previewDiffs: SanitizePreviewDiff[];
  actionCount: number;
  networkCount: number;
  inversionCount: number;
}

export interface ExportBundleResponse {
  ok: true;
  filename: string;
  base64: string;
  byteLength: number;
  report: PrivacyReport;
}
