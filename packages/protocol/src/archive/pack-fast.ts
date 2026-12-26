import { strToU8, zipSync, type Zippable } from 'fflate';
import type { NetworkRecord, RebugBundle } from '../schemas.js';

export const BLOB_REF_PREFIX = 'blob:';
export const DEFAULT_BLOB_THRESHOLD_BYTES = 16 * 1024;

export interface PackBundleOptions {
  /** Bodies larger than this byte length are stored deduplicated under blobs/. Default: 16KB */
  blobThresholdBytes?: number;
  /** ZIP compression level 0..9. Default: 6 */
  compressionLevel?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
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

/**
 * Lightweight zero-Zod .rebug ZIP packer for browser SDK & extension runtimes.
 * Produces the exact same wire format as `packRebugBundle` without pulling Zod into browser bundles.
 */
export async function packRebugBundleFast(
  bundle: RebugBundle,
  options: PackBundleOptions = {},
): Promise<Uint8Array> {
  const thresholdBytes = options.blobThresholdBytes ?? DEFAULT_BLOB_THRESHOLD_BYTES;
  const level = options.compressionLevel ?? 6;
  const blobs: Record<string, string> = { ...(bundle.blobs ?? {}) };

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

  for (const [name, imageBytes] of Object.entries(bundle.screenshots ?? {})) {
    const cleanName = name.replace(/^\/+/, '');
    files[`screenshots/${cleanName}`] = [imageBytes, { level: 0 }];
  }

  return zipSync(files, { level });
}
