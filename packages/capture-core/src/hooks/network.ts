import type { LogicalClock } from '../clock.js';

export const DEFAULT_MAX_BODY_BYTES = 256 * 1024;

const TEXTUAL_CONTENT_TYPE_RE =
  /(?:application\/(?:json|[\w.+-]+\+json|xml|[\w.+-]+\+xml|x-www-form-urlencoded|javascript|graphql)|^text\/)/i;

const FETCH_PATCHED_FLAG = Symbol.for('rebug.fetch.patched');
const XHR_PATCHED_FLAG = Symbol.for('rebug.xhr.patched');

export interface RawNetStartEvent {
  kind: 'net-start';
  id: string;
  url: string;
  method: string;
  resourceType: 'fetch' | 'xhr';
  requestHeaders: Record<string, string>;
  requestBody?: string;
  startSeq: number;
  startPerfTime: number;
}

export interface RawNetEndEvent {
  kind: 'net-end';
  id: string;
  endSeq: number;
  endPerfTime: number;
  responseStatus: number;
  responseHeaders: Record<string, string>;
  responseBody?: string;
  truncated?: boolean;
}

export interface RawNetErrorEvent {
  kind: 'net-error';
  id: string;
  endSeq: number;
  endPerfTime: number;
  errorText: string;
}

export type RawNetEvent = RawNetStartEvent | RawNetEndEvent | RawNetErrorEvent;

export interface NetworkHookOptions {
  maxBodyBytes?: number;
  ignoreUrlPattern?: RegExp;
  targetGlobal?: typeof globalThis & { location?: { href?: string } };
  targetXhr?: typeof XMLHttpRequest;
}

function isTextualContentType(contentType: string | null | undefined): boolean {
  if (!contentType) return true; // If omitted, attempt safe UTF-8 text check with size cap
  return TEXTUAL_CONTENT_TYPE_RE.test(contentType);
}

function truncateTextToByteLimit(
  text: string,
  maxBytes: number,
): { content: string; truncated: boolean } {
  const encoder = new TextEncoder();
  const encoded = encoder.encode(text);
  if (encoded.byteLength <= maxBytes) {
    return { content: text, truncated: false };
  }
  const sliced = encoded.slice(0, maxBytes);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  return { content: decoder.decode(sliced), truncated: true };
}

function headersToRecord(headers: HeadersInit | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!headers) return result;
  if (typeof Headers !== 'undefined' && headers instanceof Headers) {
    headers.forEach((value, key) => {
      result[key] = value;
    });
    return result;
  }
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      result[key] = value;
    }
    return result;
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined) result[key] = String(value);
  }
  return result;
}

function resolveAbsoluteUrl(rawUrl: string, baseHref?: string): string {
  try {
    return baseHref ? new URL(rawUrl, baseHref).toString() : new URL(rawUrl).toString();
  } catch {
    return rawUrl;
  }
}

function serializeRequestBody(body: BodyInit | Document | null | undefined, maxBytes: number): string | undefined {
  if (body === null || body === undefined) return undefined;
  if (typeof body === 'string') {
    return truncateTextToByteLimit(body, maxBytes).content;
  }
  if (typeof URLSearchParams !== 'undefined' && body instanceof URLSearchParams) {
    return truncateTextToByteLimit(body.toString(), maxBytes).content;
  }
  if (typeof FormData !== 'undefined' && body instanceof FormData) {
    const entries: Record<string, string> = {};
    body.forEach((value, key) => {
      entries[key] = typeof value === 'string' ? value : `[File:${value.name}]`;
    });
    return truncateTextToByteLimit(JSON.stringify(entries), maxBytes).content;
  }
  return undefined;
}

async function readClonedResponseBody(
  cloned: Response,
  maxBytes: number,
): Promise<{ content?: string; truncated?: boolean }> {
  const contentType = cloned.headers?.get?.('content-type');
  if (contentType && !isTextualContentType(contentType)) {
    return {};
  }
  try {
    const text = await cloned.text();
    if (!text) return { content: '' };
    const { content, truncated } = truncateTextToByteLimit(text, maxBytes);
    return truncated ? { content, truncated: true } : { content };
  } catch {
    return {};
  }
}

function parseXhrResponseHeaders(rawHeaders: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawHeaders) return out;
  for (const line of rawHeaders.trim().split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = line.slice(idx + 1).trim();
    out[key] = out[key] ? `${out[key]}, ${val}` : val;
  }
  return out;
}

/**
 * Installs a non-intrusive window.fetch proxy that clones responses before reading bodies
 * and stamps exact JS-visible startSeq/endSeq anchors on the shared LogicalClock.
 */
export function installFetchHook(
  clock: LogicalClock,
  emit: (event: RawNetEvent) => void,
  options: NetworkHookOptions = {},
): () => void {
  const target = options.targetGlobal ?? (globalThis as typeof globalThis & { location?: { href?: string } });
  const origFetch = target.fetch;
  if (typeof origFetch !== 'function') {
    return () => {};
  }
  if ((origFetch as unknown as Record<symbol, unknown>)[FETCH_PATCHED_FLAG]) {
    return () => {};
  }

  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const ignorePattern = options.ignoreUrlPattern;

  const patchedFetch: typeof fetch = async function rebugPatchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const resolvedUrl = resolveAbsoluteUrl(rawUrl, target.location?.href);

    if (ignorePattern && ignorePattern.test(resolvedUrl)) {
      return origFetch.call(target, input, init);
    }

    const reqId = clock.nextId('req');
    const method = (
      init?.method ??
      (typeof Request !== 'undefined' && input instanceof Request ? input.method : 'GET')
    ).toUpperCase();

    const baseHeaders =
      typeof Request !== 'undefined' && input instanceof Request
        ? headersToRecord(input.headers)
        : {};
    const requestHeaders = { ...baseHeaders, ...headersToRecord(init?.headers) };
    const requestBody = serializeRequestBody(init?.body, maxBodyBytes);

    const startSeq = clock.nextSeq();
    const startPerfTime = clock.perfNow();

    emit({
      kind: 'net-start',
      id: reqId,
      url: resolvedUrl,
      method,
      resourceType: 'fetch',
      requestHeaders,
      ...(requestBody !== undefined ? { requestBody } : {}),
      startSeq,
      startPerfTime,
    });

    try {
      const response = await origFetch.call(target, input, init);
      // Stamp logical endSeq at the exact moment the response resolves to application code
      const endSeq = clock.nextSeq();
      const endPerfTime = clock.perfNow();
      const responseHeaders = headersToRecord(response.headers);

      // CRITICAL: clone() before reading body so application ReadableStream is never consumed!
      const cloned = typeof response.clone === 'function' ? response.clone() : null;
      if (cloned) {
        void readClonedResponseBody(cloned, maxBodyBytes).then((bodyInfo) => {
          emit({
            kind: 'net-end',
            id: reqId,
            endSeq,
            endPerfTime,
            responseStatus: response.status,
            responseHeaders,
            ...(bodyInfo.content !== undefined ? { responseBody: bodyInfo.content } : {}),
            ...(bodyInfo.truncated ? { truncated: true } : {}),
          });
        });
      } else {
        emit({
          kind: 'net-end',
          id: reqId,
          endSeq,
          endPerfTime,
          responseStatus: response.status,
          responseHeaders,
        });
      }

      return response;
    } catch (err) {
      emit({
        kind: 'net-error',
        id: reqId,
        endSeq: clock.nextSeq(),
        endPerfTime: clock.perfNow(),
        errorText: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
      });
      throw err;
    }
  };

  (patchedFetch as unknown as Record<symbol, unknown>)[FETCH_PATCHED_FLAG] = true;
  target.fetch = patchedFetch;

  let uninstalled = false;
  return () => {
    if (uninstalled) return;
    uninstalled = true;
    if (target.fetch === patchedFetch) {
      target.fetch = origFetch;
    }
  };
}

interface XhrMeta {
  id?: string;
  method: string;
  url: string;
  requestHeaders: Record<string, string>;
  ignored?: boolean;
}

/**
 * Installs a non-intrusive XMLHttpRequest.prototype proxy with logical sequence stamping.
 */
export function installXhrHook(
  clock: LogicalClock,
  emit: (event: RawNetEvent) => void,
  options: NetworkHookOptions = {},
): () => void {
  const XhrCtor = options.targetXhr ?? globalThis.XMLHttpRequest;
  if (!XhrCtor || !XhrCtor.prototype) {
    return () => {};
  }
  const proto = XhrCtor.prototype;
  if ((proto.send as unknown as Record<symbol, unknown>)[XHR_PATCHED_FLAG]) {
    return () => {};
  }

  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const ignorePattern = options.ignoreUrlPattern;
  const targetGlobal = options.targetGlobal ?? (globalThis as typeof globalThis & { location?: { href?: string } });

  const origOpen = proto.open;
  const origSetRequestHeader = proto.setRequestHeader;
  const origSend = proto.send;
  const metaMap = new WeakMap<XMLHttpRequest, XhrMeta>();

  const patchedOpen = function rebugXhrOpen(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null,
  ): void {
    const resolvedUrl = resolveAbsoluteUrl(String(url), targetGlobal.location?.href);
    metaMap.set(this, {
      method: method.toUpperCase(),
      url: resolvedUrl,
      requestHeaders: {},
      ignored: Boolean(ignorePattern && ignorePattern.test(resolvedUrl)),
    });
    if (arguments.length <= 2) {
      origOpen.call(this, method, url as string, true);
    } else {
      origOpen.call(this, method, url as string, async ?? true, username, password);
    }
  };

  const patchedSetRequestHeader = function rebugXhrSetHeader(
    this: XMLHttpRequest,
    name: string,
    value: string,
  ): void {
    const meta = metaMap.get(this);
    if (meta) {
      meta.requestHeaders[name] = meta.requestHeaders[name]
        ? `${meta.requestHeaders[name]}, ${value}`
        : value;
    }
    origSetRequestHeader.call(this, name, value);
  };

  const patchedSend = function rebugXhrSend(
    this: XMLHttpRequest,
    body?: Document | XMLHttpRequestBodyInit | null,
  ): void {
    const meta = metaMap.get(this);
    if (!meta || meta.ignored) {
      return origSend.call(this, body);
    }

    const reqId = clock.nextId('req');
    meta.id = reqId;
    const requestBody = serializeRequestBody(body, maxBodyBytes);
    const startSeq = clock.nextSeq();
    const startPerfTime = clock.perfNow();

    emit({
      kind: 'net-start',
      id: reqId,
      url: meta.url,
      method: meta.method,
      resourceType: 'xhr',
      requestHeaders: { ...meta.requestHeaders },
      ...(requestBody !== undefined ? { requestBody } : {}),
      startSeq,
      startPerfTime,
    });

    let finalized = false;
    const finalizeError = (reason: string) => {
      if (finalized) return;
      finalized = true;
      emit({
        kind: 'net-error',
        id: reqId,
        endSeq: clock.nextSeq(),
        endPerfTime: clock.perfNow(),
        errorText: reason,
      });
    };

    const finalizeLoad = () => {
      if (finalized) return;
      finalized = true;
      const endSeq = clock.nextSeq();
      const endPerfTime = clock.perfNow();
      const rawHeaders =
        typeof this.getAllResponseHeaders === 'function' ? this.getAllResponseHeaders() : '';
      const responseHeaders = parseXhrResponseHeaders(rawHeaders);
      const contentType = responseHeaders['content-type'];

      let responseBody: string | undefined;
      let truncated: boolean | undefined;
      if (
        (this.responseType === '' || this.responseType === 'text') &&
        isTextualContentType(contentType)
      ) {
        try {
          const text = typeof this.responseText === 'string' ? this.responseText : '';
          const res = truncateTextToByteLimit(text, maxBodyBytes);
          responseBody = res.content;
          if (res.truncated) truncated = true;
        } catch {
          // ignore unreadable responseText
        }
      }

      emit({
        kind: 'net-end',
        id: reqId,
        endSeq,
        endPerfTime,
        responseStatus: this.status,
        responseHeaders,
        ...(responseBody !== undefined ? { responseBody } : {}),
        ...(truncated ? { truncated: true } : {}),
      });
    };

    this.addEventListener('error', () => finalizeError('NetworkError: XHR request failed'), { once: true });
    this.addEventListener('abort', () => finalizeError('AbortError: XHR request aborted'), { once: true });
    this.addEventListener('timeout', () => finalizeError('TimeoutError: XHR request timed out'), { once: true });
    this.addEventListener('load', finalizeLoad, { once: true });

    return origSend.call(this, body);
  };

  (patchedSend as unknown as Record<symbol, unknown>)[XHR_PATCHED_FLAG] = true;
  proto.open = patchedOpen as typeof proto.open;
  proto.setRequestHeader = patchedSetRequestHeader;
  proto.send = patchedSend;

  let uninstalled = false;
  return () => {
    if (uninstalled) return;
    uninstalled = true;
    if (proto.open === patchedOpen) proto.open = origOpen;
    if (proto.setRequestHeader === patchedSetRequestHeader) proto.setRequestHeader = origSetRequestHeader;
    if (proto.send === patchedSend) proto.send = origSend;
  };
}
