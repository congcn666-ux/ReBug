import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import {
  ActionEventSchema,
  BugOracleSchema,
  CausalGraphSchema,
  DiagnosticEventSchema,
  EnvironmentSnapshotSchema,
  NetworkRecordSchema,
  PrivacyReportSchema,
  RebugBundleSchema,
  validateBundleManifest,
  type BundleManifest,
  type BugOracle,
  type CausalGraph,
  type NetworkRecord,
  type PrivacyReport,
  type RebugBundle,
} from '../schemas.js';

export const BLOB_REF_PREFIX = 'blob:';
export const DEFAULT_BLOB_THRESHOLD_BYTES = 16 * 1024;

export type RebugArchiveErrorCode =
  | 'INVALID_ZIP'
  | 'MISSING_ENTRY'
  | 'INVALID_SCHEMA'
  | 'INCOMPATIBLE_VERSION';

export class RebugArchiveError extends Error {
  readonly code: RebugArchiveErrorCode;

  constructor(code: RebugArchiveErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'RebugArchiveError';
    this.code = code;
  }
}

export interface PackBundleOptions {
  /** Bodies larger than this byte length are stored deduplicated under blobs/. Default: 16KB */
  blobThresholdBytes?: number;
  /** ZIP compression level 0..9. Default: 6 */
  compressionLevel?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
}

export interface UnpackBundleOptions {
  /** Replace blob:sha256-... references in network records with raw body strings. Default: true */
  hydrateBlobs?: boolean;
}

export interface BundleInspection {
  manifest: BundleManifest;
  oracle: BugOracle;
  privacyReport: PrivacyReport;
  causalSummary: {
    actionTriggerCount: number;
    responseOrderEdgeCount: number;
    inversionEdgeCount: number;
    requiredRaceEdgeCount: number;
    responseBeforeActionCount: number;
  };
  blobCount: number;
  screenshotNames: string[];
  archiveByteLength: number;
}

async function sha256Hex(text: string): Promise<string> {
  const data = new Uint8Array(strToU8(text));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function encodeJsonl(items: readonly unknown[]): Uint8Array {
  if (items.length === 0) return new Uint8Array(0);
  const content = items.map((item) => JSON.stringify(item)).join('\n') + '\n';
  return strToU8(content);
}

function decodeJsonl<T>(
  bytes: Uint8Array | undefined,
  parseItem: (raw: unknown) => T,
  entryName: string,
): T[] {
  if (!bytes || bytes.length === 0) return [];
  const text = strFromU8(bytes);
  const lines = text.split(/\r?\n/);
  const result: T[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]?.trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      result.push(parseItem(parsed));
    } catch (err) {
      throw new RebugArchiveError(
        'INVALID_SCHEMA',
        `Failed to parse ${entryName} line ${i + 1}: ${err instanceof Error ? err.message : String(err)}`,
        { cause: err },
      );
    }
  }
  return result;
}

function requireEntry(files: Record<string, Uint8Array>, entryName: string): Uint8Array {
  const entry = files[entryName];
  if (!entry) {
    throw new RebugArchiveError('MISSING_ENTRY', `Missing required archive entry "${entryName}"`);
  }
  return entry;
}

function parseJsonEntry<T>(
  files: Record<string, Uint8Array>,
  entryName: string,
  parser: (raw: unknown) => T,
): T {
  const bytes = requireEntry(files, entryName);
  let raw: unknown;
  try {
    raw = JSON.parse(strFromU8(bytes));
  } catch (err) {
    throw new RebugArchiveError(
      'INVALID_SCHEMA',
      `Invalid JSON in "${entryName}": ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
  try {
    return parser(raw);
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('Incompatible .rebug schemaVersion')) {
      throw new RebugArchiveError('INCOMPATIBLE_VERSION', err.message, { cause: err });
    }
    throw new RebugArchiveError(
      'INVALID_SCHEMA',
      `Schema validation failed for "${entryName}": ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}

async function externalizeBody(
  body: string | undefined,
  thresholdBytes: number,
  blobs: Record<string, string>,
): Promise<string | undefined> {
  if (body === undefined) return undefined;
  if (body.startsWith(BLOB_REF_PREFIX)) return body;
  const byteLength = strToU8(body).byteLength;
  if (byteLength <= thresholdBytes) return body;
  const hash = await sha256Hex(body);
  const blobKey = `sha256-${hash}`;
  blobs[blobKey] = body;
  return `${BLOB_REF_PREFIX}${blobKey}`;
}

function hydrateBody(body: string | undefined, blobs: Record<string, string>): string | undefined {
  if (body === undefined) return undefined;
  if (!body.startsWith(BLOB_REF_PREFIX)) return body;
  const blobKey = body.slice(BLOB_REF_PREFIX.length);
  const resolved = blobs[blobKey];
  return resolved !== undefined ? resolved : body;
}

/**
 * Packs a validated RebugBundle into a compressed .rebug ZIP byte array.
 * Bodies larger than `blobThresholdBytes` (default 16KB) are automatically deduplicated into `blobs/`.
 */
export async function packRebugBundle(
  bundleInput: RebugBundle,
  options: PackBundleOptions = {},
): Promise<Uint8Array> {
  const bundle = RebugBundleSchema.parse(bundleInput);
  validateBundleManifest(bundle.manifest);

  const thresholdBytes = options.blobThresholdBytes ?? DEFAULT_BLOB_THRESHOLD_BYTES;
  const level = options.compressionLevel ?? 6;
  const blobs: Record<string, string> = { ...bundle.blobs };

  const normalizedNetwork: NetworkRecord[] = [];
  for (const record of bundle.network) {
    const requestBody = await externalizeBody(record.requestBody, thresholdBytes, blobs);
    const responseBody = await externalizeBody(record.responseBody, thresholdBytes, blobs);
    normalizedNetwork.push({
      ...record,
      ...(requestBody !== undefined ? { requestBody } : {}),
      ...(responseBody !== undefined ? { responseBody } : {}),
    });
  }

  const files: Zippable = {
    'manifest.json': strToU8(JSON.stringify(bundle.manifest, null, 2)),
    'snapshot.json': strToU8(JSON.stringify(bundle.snapshot, null, 2)),
    'checkpoints.jsonl': encodeJsonl(bundle.checkpoints),
    'actions.jsonl': encodeJsonl(bundle.actions),
    'network.jsonl': encodeJsonl(normalizedNetwork),
    'diagnostics.jsonl': encodeJsonl(bundle.diagnostics),
    'causal-graph.json': strToU8(JSON.stringify(bundle.causalGraph, null, 2)),
    'oracle.json': strToU8(JSON.stringify(bundle.oracle, null, 2)),
    'privacy-report.json': strToU8(JSON.stringify(bundle.privacyReport, null, 2)),
  };

  for (const [blobKey, content] of Object.entries(blobs)) {
    files[`blobs/${blobKey}`] = strToU8(content);
  }

  for (const [name, imageBytes] of Object.entries(bundle.screenshots)) {
    const cleanName = name.replace(/^\/+/, '');
    files[`screenshots/${cleanName}`] = [imageBytes, { level: 0 }];
  }

  return zipSync(files, { level });
}

function safeUnzip(bytes: Uint8Array): Record<string, Uint8Array> {
  if (!bytes || bytes.byteLength < 22) {
    throw new RebugArchiveError('INVALID_ZIP', 'Archive buffer is empty or truncated');
  }
  try {
    return unzipSync(bytes);
  } catch (err) {
    throw new RebugArchiveError(
      'INVALID_ZIP',
      `Failed to decompress .rebug archive: ${err instanceof Error ? err.message : String(err)}`,
      { cause: err },
    );
  }
}

/**
 * Unpacks and strictly validates a .rebug ZIP byte array into a RebugBundle.
 */
export async function unpackRebugBundle(
  bytes: Uint8Array,
  options: UnpackBundleOptions = {},
): Promise<RebugBundle> {
  const hydrateBlobs = options.hydrateBlobs ?? true;
  const files = safeUnzip(bytes);

  const manifest = parseJsonEntry(files, 'manifest.json', validateBundleManifest);
  const snapshot = parseJsonEntry(files, 'snapshot.json', (raw) =>
    EnvironmentSnapshotSchema.parse(raw),
  );
  const causalGraph = parseJsonEntry(files, 'causal-graph.json', (raw) =>
    CausalGraphSchema.parse(raw),
  );
  const oracle = parseJsonEntry(files, 'oracle.json', (raw) => BugOracleSchema.parse(raw));
  const privacyReport = parseJsonEntry(files, 'privacy-report.json', (raw) =>
    PrivacyReportSchema.parse(raw),
  );

  const checkpoints = decodeJsonl(
    files['checkpoints.jsonl'],
    (raw) => EnvironmentSnapshotSchema.parse(raw),
    'checkpoints.jsonl',
  );
  const actions = decodeJsonl(
    files['actions.jsonl'],
    (raw) => ActionEventSchema.parse(raw),
    'actions.jsonl',
  );
  const rawNetwork = decodeJsonl(
    files['network.jsonl'],
    (raw) => NetworkRecordSchema.parse(raw),
    'network.jsonl',
  );
  const diagnostics = decodeJsonl(
    files['diagnostics.jsonl'],
    (raw) => DiagnosticEventSchema.parse(raw),
    'diagnostics.jsonl',
  );

  const blobs: Record<string, string> = {};
  const screenshots: Record<string, Uint8Array> = {};

  for (const [entryPath, content] of Object.entries(files)) {
    if (entryPath.startsWith('blobs/') && entryPath.length > 'blobs/'.length) {
      const key = entryPath.slice('blobs/'.length);
      blobs[key] = strFromU8(content);
    } else if (entryPath.startsWith('screenshots/') && entryPath.length > 'screenshots/'.length) {
      const name = entryPath.slice('screenshots/'.length);
      screenshots[name] = new Uint8Array(content);
    }
  }

  const network: NetworkRecord[] = hydrateBlobs
    ? rawNetwork.map((rec) => {
        const requestBody = hydrateBody(rec.requestBody, blobs);
        const responseBody = hydrateBody(rec.responseBody, blobs);
        return {
          ...rec,
          ...(requestBody !== undefined ? { requestBody } : {}),
          ...(responseBody !== undefined ? { responseBody } : {}),
        };
      })
    : rawNetwork;

  return {
    manifest,
    snapshot,
    checkpoints,
    actions,
    network,
    diagnostics,
    causalGraph,
    oracle,
    privacyReport,
    blobs: hydrateBlobs ? {} : blobs,
    screenshots,
  };
}

/**
 * Lightweight metadata inspection without parsing actions/network/blobs.
 */
export function inspectRebugBundle(bytes: Uint8Array): BundleInspection {
  const files = safeUnzip(bytes);

  const manifest = parseJsonEntry(files, 'manifest.json', validateBundleManifest);
  const oracle = parseJsonEntry(files, 'oracle.json', (raw) => BugOracleSchema.parse(raw));
  const privacyReport = parseJsonEntry(files, 'privacy-report.json', (raw) =>
    PrivacyReportSchema.parse(raw),
  );
  const causalGraph: CausalGraph = parseJsonEntry(files, 'causal-graph.json', (raw) =>
    CausalGraphSchema.parse(raw),
  );

  let blobCount = 0;
  const screenshotNames: string[] = [];
  for (const entryPath of Object.keys(files)) {
    if (entryPath.startsWith('blobs/') && entryPath.length > 'blobs/'.length) {
      blobCount++;
    } else if (entryPath.startsWith('screenshots/') && entryPath.length > 'screenshots/'.length) {
      screenshotNames.push(entryPath.slice('screenshots/'.length));
    }
  }

  return {
    manifest,
    oracle,
    privacyReport,
    causalSummary: {
      actionTriggerCount: causalGraph.actionTriggers.length,
      responseOrderEdgeCount: causalGraph.responseOrderEdges.length,
      inversionEdgeCount: causalGraph.responseOrderEdges.filter((e) => e.isInversion).length,
      requiredRaceEdgeCount: causalGraph.responseOrderEdges.filter((e) => e.required).length,
      responseBeforeActionCount: causalGraph.responseBeforeAction.length,
    },
    blobCount,
    screenshotNames,
    archiveByteLength: bytes.byteLength,
  };
}
