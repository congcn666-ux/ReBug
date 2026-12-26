import type { Page } from 'playwright';
import type { BugOracle, OracleStatus } from '@rebug/protocol';
import { resolveElementLocator } from '../replay/locator-resolver.js';

export interface CapturedPageError {
  message: string;
  stack?: string;
  fingerprint: string;
}

export interface CapturedHttpResponse {
  url: string;
  status: number;
}

export interface OracleEvaluationResult {
  status: OracleStatus;
  reason: string;
  matchedEvidence?: string;
  newPageErrors: CapturedPageError[];
  newHttp5xx: CapturedHttpResponse[];
}

export interface ExecutionProgressState {
  completedAllActions: boolean;
  failureError?: string;
}

export type CustomOracleEvaluator = (
  page: Page,
  oracle: BugOracle,
  collector: OracleSignalCollector,
) => Promise<OracleEvaluationResult | null>;

/**
 * Normalizes dynamic tokens (UUIDs, long numbers, origins, hex IDs) out of error messages.
 */
export function normalizeErrorMessage(message: string): string {
  return message
    .replace(/https?:\/\/[^/\s:]+(?::\d+)?/g, '')
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>')
    .replace(/\b\d{6,}\b/g, '<num>')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Computes a build-hash-resilient stack fingerprint from the top 3 frames.
 * Strips protocol/host/port, Vite/Webpack chunk hashes (e.g. `index-DV21AyCM.js` -> `index.js`),
 * and line/column numbers so fingerprints stay stable across local rebuilds.
 */
export function computeStackFingerprint(stack: string | undefined): string {
  if (!stack) return '';
  const lines = stack
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at ') || l.includes('@'));

  const frames: string[] = [];
  for (const line of lines) {
    if (frames.length >= 3) break;
    // Match V8 style: "at fnName (http://.../assets/index-AbC123.js:12:34)" or "at http://.../app.js:1:2"
    const v8Match = /^at\s+(?:([^\s(]+)\s+\()?([^)]+)\)?$/.exec(line);
    let fnName = '<anonymous>';
    let locPart = line;
    if (v8Match) {
      fnName = v8Match[1] || '<anonymous>';
      locPart = v8Match[2] || '';
    } else if (line.includes('@')) {
      const idx = line.indexOf('@');
      fnName = line.slice(0, idx) || '<anonymous>';
      locPart = line.slice(idx + 1);
    }

    // Strip query string, line:col, and origin
    const cleanedLoc = locPart
      .replace(/\?[^:)\s]*/g, '')
      .replace(/:\d+:\d+$/, '')
      .replace(/:\d+$/, '');
    const fileSegment = cleanedLoc.split('/').pop() || cleanedLoc;
    // Strip bundler content hashes like index-DV21AyCM.js or app.8f2a1c9b.mjs
    const stableFile = fileSegment.replace(/[-.][A-Za-z0-9_]{6,}(\.(?:m?js|cjs|tsx?|jsx?))$/i, '$1');
    if (stableFile) {
      frames.push(`${fnName}@${stableFile}`);
    }
  }

  return frames.join(' > ');
}

/**
 * Matches a candidate string against either a `/regex/flags` pattern or case-insensitive substring.
 */
export function matchOraclePattern(candidate: string, pattern: string): boolean {
  if (!pattern) return false;
  const regexLiteral = /^\/(.+)\/([gimsuy]*)$/.exec(pattern.trim());
  if (regexLiteral) {
    try {
      const re = new RegExp(regexLiteral[1]!, regexLiteral[2]);
      return re.test(candidate);
    } catch {
      // Fall through to substring match
    }
  }
  const lowerCand = candidate.toLowerCase();
  const lowerPat = pattern.toLowerCase();
  if (lowerCand.includes(lowerPat)) return true;
  return normalizeErrorMessage(candidate).toLowerCase().includes(normalizeErrorMessage(pattern).toLowerCase());
}

/**
 * Collects runtime page errors, console errors, and HTTP responses during a replay run.
 */
export class OracleSignalCollector {
  readonly pageErrors: CapturedPageError[] = [];
  readonly consoleErrors: string[] = [];
  readonly httpResponses: CapturedHttpResponse[] = [];
  private detachFns: Array<() => void> = [];

  attach(page: Page): void {
    const onPageError = (err: Error) => {
      this.recordPageError(err.message || String(err), err.stack);
    };
    const onConsole = (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === 'error') {
        this.recordConsoleError(msg.text());
      }
    };
    const onResponse = (resp: { url: () => string; status: () => number }) => {
      this.recordHttpResponse(resp.url(), resp.status());
    };

    page.on('pageerror', onPageError);
    page.on('console', onConsole);
    page.on('response', onResponse);

    this.detachFns.push(() => {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
      page.off('response', onResponse);
    });
  }

  detach(): void {
    for (const fn of this.detachFns) fn();
    this.detachFns = [];
  }

  recordPageError(message: string, stack?: string): void {
    this.pageErrors.push({
      message,
      ...(stack ? { stack } : {}),
      fingerprint: computeStackFingerprint(stack),
    });
  }

  recordConsoleError(text: string): void {
    this.consoleErrors.push(text);
  }

  recordHttpResponse(url: string, status: number): void {
    this.httpResponses.push({ url, status });
  }

  getHttp5xx(): CapturedHttpResponse[] {
    return this.httpResponses.filter((r) => r.status >= 500);
  }
}

function checkPassiveOracleHit(
  oracle: BugOracle,
  collector: OracleSignalCollector,
): { matched: boolean; evidence?: string } {
  if (oracle.kind === 'js-error') {
    for (const err of collector.pageErrors) {
      const msgHit = matchOraclePattern(err.message, oracle.messagePattern);
      const fpHit =
        !oracle.stackFingerprint ||
        (err.fingerprint.length > 0 &&
          err.fingerprint.toLowerCase().includes(oracle.stackFingerprint.toLowerCase()));
      if (msgHit && fpHit) {
        return { matched: true, evidence: `${err.message}${err.fingerprint ? ` [${err.fingerprint}]` : ''}` };
      }
    }
    return { matched: false };
  }

  if (oracle.kind === 'console-error') {
    for (const msg of collector.consoleErrors) {
      if (matchOraclePattern(msg, oracle.pattern)) {
        return { matched: true, evidence: msg };
      }
    }
    return { matched: false };
  }

  if (oracle.kind === 'http-error') {
    const codes = new Set(oracle.statusCodes);
    for (const resp of collector.httpResponses) {
      if (codes.has(resp.status) && matchOraclePattern(resp.url, oracle.urlPattern)) {
        return { matched: true, evidence: `HTTP ${resp.status} ${resp.url}` };
      }
    }
    return { matched: false };
  }

  return { matched: false };
}

/**
 * Evaluates a BugOracle against the live page and collected runtime signals,
 * strictly enforcing the three-state contract: REPRODUCED | NOT_REPRODUCED | INVALID.
 */
export async function evaluateBugOracle(
  page: Page | null,
  oracle: BugOracle,
  collector: OracleSignalCollector,
  progress: ExecutionProgressState,
  options: {
    domTimeoutMs?: number;
    pluginEvaluators?: CustomOracleEvaluator[];
  } = {},
): Promise<OracleEvaluationResult> {
  const newPageErrors = collector.pageErrors.slice();
  const newHttp5xx = collector.getHttp5xx();

  // Allow custom plugin evaluators to intercept first if configured
  if (page && options.pluginEvaluators && options.pluginEvaluators.length > 0) {
    for (const evaluator of options.pluginEvaluators) {
      const customResult = await evaluator(page, oracle, collector);
      if (customResult) {
        if (!progress.completedAllActions && customResult.status === 'NOT_REPRODUCED') {
          return { status: 'INVALID', reason: progress.failureError ?? 'Incomplete replay', newPageErrors, newHttp5xx };
        }
        return { ...customResult, newPageErrors, newHttp5xx };
      }
    }
  }

  // 1. Passive signal oracles (js-error / console-error / http-error) may trigger mid-flow!
  if (oracle.kind === 'js-error' || oracle.kind === 'console-error' || oracle.kind === 'http-error') {
    const hit = checkPassiveOracleHit(oracle, collector);
    if (hit.matched) {
      return {
        status: 'REPRODUCED',
        reason: `Matched ${oracle.kind} oracle`,
        matchedEvidence: hit.evidence,
        newPageErrors,
        newHttp5xx,
      };
    }

    // CRITICAL INVARIANT: If actions did not complete (e.g. locator timeout), NEVER return NOT_REPRODUCED!
    if (!progress.completedAllActions) {
      return {
        status: 'INVALID',
        reason: progress.failureError ?? 'Replay aborted before completing all actions',
        newPageErrors,
        newHttp5xx,
      };
    }

    if (oracle.kind === 'http-error' &&
        !collector.httpResponses.some((response) => matchOraclePattern(response.url, oracle.urlPattern))) {
      return {
        status: 'INVALID',
        reason: 'No response matched the HTTP oracle endpoint',
        newPageErrors,
        newHttp5xx,
      };
    }

    return {
      status: 'NOT_REPRODUCED',
      reason: `All actions completed without triggering ${oracle.kind} oracle`,
      newPageErrors,
      newHttp5xx,
    };
  }

  // 2. Active page oracles (dom-state / custom-script) require actions to have completed
  if (!progress.completedAllActions || !page) {
    return {
      status: 'INVALID',
      reason: progress.failureError ?? 'Replay did not finish actions before active DOM oracle check',
      newPageErrors,
      newHttp5xx,
    };
  }

  if (oracle.kind === 'dom-state') {
    const timeoutMs = options.domTimeoutMs ?? 2000;

    if (oracle.matcher === 'not-exists') {
      try {
        await resolveElementLocator(page, oracle.locator, {
          probeTimeoutMs: 250,
          finalTimeoutMs: Math.min(timeoutMs, 800),
          state: 'attached',
        });
        return {
          status: 'NOT_REPRODUCED',
          reason: 'Target element exists (not-exists bad state did not occur)',
          newPageErrors,
          newHttp5xx,
        };
      } catch {
        return {
          status: 'REPRODUCED',
          reason: 'Target element is missing (matched not-exists oracle)',
          matchedEvidence: `Missing ${oracle.locator.testId ?? oracle.locator.cssSelector}`,
          newPageErrors,
          newHttp5xx,
        };
      }
    }

    if (oracle.matcher === 'exists') {
      try {
        const resolved = await resolveElementLocator(page, oracle.locator, {
          probeTimeoutMs: 250,
          finalTimeoutMs: Math.min(timeoutMs, 1000),
          state: 'visible',
        });
        return {
          status: 'REPRODUCED',
          reason: 'Bad element appeared (matched exists oracle)',
          matchedEvidence: resolved.description,
          newPageErrors,
          newHttp5xx,
        };
      } catch {
        return {
          status: 'NOT_REPRODUCED',
          reason: 'Bad element did not appear',
          newPageErrors,
          newHttp5xx,
        };
      }
    }

    // contains-text / equals-text / attribute-equals require locating the inspected container
    let resolved;
    try {
      resolved = await resolveElementLocator(page, oracle.locator, {
        probeTimeoutMs: 300,
        finalTimeoutMs: timeoutMs,
        state: 'attached',
      });
    } catch (err) {
      return {
        status: 'INVALID',
        reason: `Could not locate DOM oracle target element: ${err instanceof Error ? err.message : String(err)}`,
        newPageErrors,
        newHttp5xx,
      };
    }

    if (oracle.matcher === 'attribute-equals') {
      const attrName = oracle.attributeName ?? 'class';
      const actual = (await resolved.locator.getAttribute(attrName)) ?? '';
      const matched = actual === oracle.expectedBadValue;
      return {
        status: matched ? 'REPRODUCED' : 'NOT_REPRODUCED',
        reason: matched
          ? `Attribute ${attrName} matched expected bad value`
          : `Attribute ${attrName}="${actual}" did not match "${oracle.expectedBadValue}"`,
        matchedEvidence: `${attrName}=${actual}`,
        newPageErrors,
        newHttp5xx,
      };
    }

    const actualText = ((await resolved.locator.textContent()) ?? '').replace(/\s+/g, ' ').trim();
    const expected = oracle.expectedBadValue.replace(/\s+/g, ' ').trim();
    const matched =
      oracle.matcher === 'equals-text' ? actualText === expected : actualText.includes(expected);

    return {
      status: matched ? 'REPRODUCED' : 'NOT_REPRODUCED',
      reason: matched
        ? `DOM element text matched bad state (${oracle.matcher}: "${expected}")`
        : `DOM element text "${actualText.slice(0, 80)}" did not match bad state "${expected}"`,
      matchedEvidence: actualText.slice(0, 160),
      newPageErrors,
      newHttp5xx,
    };
  }

  // 3. custom-script oracle
  if (oracle.kind === 'custom-script') {
    try {
      const result = await page.evaluate(
        (source) => {
          const fn = new Function(source) as () => unknown;
          return fn();
        },
        oracle.predicateSource,
      );
      const matched = Boolean(result);
      return {
        status: matched ? 'REPRODUCED' : 'NOT_REPRODUCED',
        reason: matched ? 'Custom script oracle returned truthy' : 'Custom script oracle returned falsy',
        matchedEvidence: String(result),
        newPageErrors,
        newHttp5xx,
      };
    } catch (err) {
      return {
        status: 'INVALID',
        reason: `Custom script oracle threw error: ${err instanceof Error ? err.message : String(err)}`,
        newPageErrors,
        newHttp5xx,
      };
    }
  }

  return {
    status: 'INVALID',
    reason: 'Unsupported oracle kind',
    newPageErrors,
    newHttp5xx,
  };
}
