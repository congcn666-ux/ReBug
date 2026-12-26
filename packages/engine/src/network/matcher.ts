import { createHash } from 'node:crypto';
import type { NetworkRecord } from '@rebug/protocol';

export const DEFAULT_IGNORE_QUERY_PARAMS = [
  '_t',
  'timestamp',
  'nonce',
  'traceId',
  'trace_id',
  'requestId',
  'request_id',
  'reqId',
  'cacheBust',
] as const;

export const DEFAULT_IGNORE_BODY_FIELDS = [
  'timestamp',
  'nonce',
  'traceId',
  'trace_id',
  'requestId',
  'request_id',
] as const;

export interface IncomingRequestLike {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string | null;
}

export interface RequestMatcherOptions {
  ignoreQueryParams?: string[];
  ignoreBodyFields?: string[];
  customNormalizeUrl?: (url: string) => string;
}

interface IndexedEntry {
  record: NetworkRecord;
  exactKey: string;
  baseKey: string;
  consumed: boolean;
}

function canonicalizeJson(value: unknown, ignoreFields: ReadonlySet<string>): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeJson(item, ignoreFields));
  }
  if (value && typeof value === 'object') {
    const sortedKeys = Object.keys(value as Record<string, unknown>).sort();
    const out: Record<string, unknown> = {};
    for (const k of sortedKeys) {
      if (ignoreFields.has(k.toLowerCase())) continue;
      out[k] = canonicalizeJson((value as Record<string, unknown>)[k], ignoreFields);
    }
    return out;
  }
  return value;
}

function hashBody(body: string | null | undefined, ignoreFields: ReadonlySet<string>): string {
  if (!body || body.trim().length === 0) return '';
  const trimmed = body.trim();
  let normalized = trimmed;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      normalized = JSON.stringify(canonicalizeJson(parsed, ignoreFields));
    } catch {
      // Keep raw trimmed text if not valid JSON
    }
  }
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
}

/**
 * Normalizes a request URL by stripping origin/protocol, filtering dynamic query parameters,
 * and lexicographically sorting remaining query pairs.
 */
export function normalizeRequestUrl(
  rawUrl: string,
  ignoreParams: ReadonlySet<string>,
  customNormalizeUrl?: (url: string) => string,
): string {
  const pre = customNormalizeUrl ? customNormalizeUrl(rawUrl) : rawUrl;
  try {
    const parsed = new URL(pre, 'http://rebug.local');
    const kept: Array<[string, string]> = [];
    for (const [k, v] of parsed.searchParams.entries()) {
      if (ignoreParams.has(k.toLowerCase())) continue;
      kept.push([k, v]);
    }
    kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const queryStr = kept
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    return queryStr ? `${parsed.pathname}?${queryStr}` : parsed.pathname;
  } catch {
    return pre;
  }
}

/**
 * Multi-level deterministic request matcher with FIFO queue consumption per signature.
 * Level 1: METHOD + normalizedPath?sortedQuery + canonicalBodyHash
 * Level 2: METHOD + normalizedPath?sortedQuery (fallback when body differs slightly)
 */
export class RequestMatcher {
  private readonly ignoreQueryParams: Set<string>;
  private readonly ignoreBodyFields: Set<string>;
  private readonly customNormalizeUrl?: (url: string) => string;

  private readonly entries: IndexedEntry[] = [];
  private readonly exactQueues = new Map<string, IndexedEntry[]>();
  private readonly baseQueues = new Map<string, IndexedEntry[]>();

  constructor(records: readonly NetworkRecord[], options: RequestMatcherOptions = {}) {
    this.ignoreQueryParams = new Set(
      [...DEFAULT_IGNORE_QUERY_PARAMS, ...(options.ignoreQueryParams ?? [])].map((k) =>
        k.toLowerCase(),
      ),
    );
    this.ignoreBodyFields = new Set(
      [...DEFAULT_IGNORE_BODY_FIELDS, ...(options.ignoreBodyFields ?? [])].map((k) =>
        k.toLowerCase(),
      ),
    );
    this.customNormalizeUrl = options.customNormalizeUrl;

    const sorted = records.slice().sort((a, b) => a.startSeq - b.startSeq || a.startPerfTime - b.startPerfTime);

    for (const record of sorted) {
      const { exactKey, baseKey } = this.computeKeys(record.method, record.url, record.requestBody);
      const entry: IndexedEntry = { record, exactKey, baseKey, consumed: false };
      this.entries.push(entry);

      const eq = this.exactQueues.get(exactKey) ?? [];
      eq.push(entry);
      this.exactQueues.set(exactKey, eq);

      const bq = this.baseQueues.get(baseKey) ?? [];
      bq.push(entry);
      this.baseQueues.set(baseKey, bq);
    }
  }

  computeKeys(method: string, url: string, body?: string | null): { exactKey: string; baseKey: string } {
    const normMethod = method.toUpperCase();
    const normUrl = normalizeRequestUrl(url, this.ignoreQueryParams, this.customNormalizeUrl);
    const bodyHash = hashBody(body, this.ignoreBodyFields);
    const baseKey = `${normMethod} ${normUrl}`;
    const exactKey = bodyHash ? `${baseKey} #${bodyHash}` : baseKey;
    return { exactKey, baseKey };
  }

  match(incoming: IncomingRequestLike): NetworkRecord | null {
    const { exactKey, baseKey } = this.computeKeys(incoming.method, incoming.url, incoming.body);

    // Level 1: exact match including canonicalized body hash
    const exactHit = this.consumeNextUnconsumed(this.exactQueues.get(exactKey));
    if (exactHit) return exactHit.record;

    // Level 2: fallback to method + normalized path + sorted filtered query
    const baseHit = this.consumeNextUnconsumed(this.baseQueues.get(baseKey));
    if (baseHit) return baseHit.record;

    return null;
  }

  private consumeNextUnconsumed(queue: IndexedEntry[] | undefined): IndexedEntry | null {
    if (!queue) return null;
    for (const entry of queue) {
      if (!entry.consumed) {
        entry.consumed = true;
        return entry;
      }
    }
    return null;
  }

  getRemaining(): NetworkRecord[] {
    return this.entries.filter((e) => !e.consumed).map((e) => e.record);
  }

  getConsumedCount(): number {
    let count = 0;
    for (const e of this.entries) {
      if (e.consumed) count += 1;
    }
    return count;
  }

  reset(): void {
    for (const e of this.entries) {
      e.consumed = false;
    }
  }
}
