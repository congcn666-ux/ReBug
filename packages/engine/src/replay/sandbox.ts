import type { Browser, BrowserContext } from 'playwright';
import type { CookieRecord, EnvironmentSnapshot } from '@rebug/protocol';

export interface ReplaySandboxOptions {
  /** Transparently rewrite recorded origin to developer's local server (e.g. http://127.0.0.1:4174 or http://127.0.0.1:4174?mode=fixed) */
  targetBaseUrl?: string;
  /** Pin Date.now() to snapshot.initialClock with monotonic offset */
  deterministicClock?: boolean;
  /** Seed Math.random() with deterministic Mulberry32 PRNG */
  deterministicRandomSeed?: number;
}

export interface CreatedReplayContext {
  context: BrowserContext;
  targetOrigin: string;
  initialUrl: string;
}

/**
 * Rewrites a recorded URL's origin to `targetBaseUrl` while preserving pathname and hash.
 * If `targetBaseUrl` itself specifies query parameters (e.g., `?mode=fixed`), those override matching query keys.
 */
export function rewriteUrlOrigin(originalUrl: string, targetBaseUrl?: string): string {
  if (!targetBaseUrl) return originalUrl;
  try {
    const orig = new URL(originalUrl);
    const target = new URL(targetBaseUrl);

    const rewritten = new URL(orig.pathname + orig.search + orig.hash, target.origin);
    // Apply any explicit query overrides from targetBaseUrl (e.g. ?mode=fixed for verification)
    for (const [k, v] of target.searchParams.entries()) {
      rewritten.searchParams.set(k, v);
    }
    return rewritten.toString();
  } catch {
    return originalUrl;
  }
}

/**
 * Adapts recorded cookies for Playwright's context.addCookies() against the target URL.
 */
export function rewriteCookiesForTarget(
  cookies: readonly CookieRecord[],
  snapshotUrl: string,
  targetBaseUrl?: string,
): Array<{
  name: string;
  value: string;
  url: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}> {
  const effectiveUrl = rewriteUrlOrigin(snapshotUrl, targetBaseUrl);
  let baseOrigin = 'http://localhost';
  let isHttps = false;
  try {
    const parsed = new URL(effectiveUrl);
    baseOrigin = parsed.origin;
    isHttps = parsed.protocol === 'https:';
  } catch {
    // fallback
  }

  return cookies.map((ck) => {
    const path = ck.path.startsWith('/') ? ck.path : `/${ck.path}`;
    return {
      name: ck.name,
      value: ck.value,
      url: `${baseOrigin}${path}`,
      ...(ck.httpOnly !== undefined ? { httpOnly: ck.httpOnly } : {}),
      // Plain http:// localhost cannot accept Secure cookies
      secure: isHttps ? Boolean(ck.secure) : false,
      ...(ck.sameSite ? { sameSite: ck.sameSite } : {}),
    };
  });
}

/**
 * Builds an init script string injected via `context.addInitScript()` BEFORE any page script runs.
 * Seeds localStorage/sessionStorage for the target origin and optionally installs deterministic clock & PRNG.
 */
export function buildInitSandboxScript(
  snapshot: EnvironmentSnapshot,
  targetOrigin: string,
  options: ReplaySandboxOptions = {},
): string {
  const payload = JSON.stringify({
    targetOrigin,
    localStorage: snapshot.localStorage,
    sessionStorage: snapshot.sessionStorage,
    initialClock: options.deterministicClock ? (snapshot.initialClock ?? Date.now()) : null,
    randomSeed: options.deterministicRandomSeed ?? null,
  });

  return `(() => {
    const cfg = ${payload};
    try {
      const SEED_MARKER = '__rebug_sandbox_seeded__';
      if (window.location.origin === cfg.targetOrigin && !window.sessionStorage.getItem(SEED_MARKER)) {
        for (const [k, v] of Object.entries(cfg.localStorage || {})) {
          window.localStorage.setItem(k, v);
        }
        for (const [k, v] of Object.entries(cfg.sessionStorage || {})) {
          window.sessionStorage.setItem(k, v);
        }
        window.sessionStorage.setItem(SEED_MARKER, '1');
      }
    } catch {}

    if (typeof cfg.initialClock === 'number') {
      const realStart = Date.now();
      const baseClock = cfg.initialClock;
      const OrigDate = Date;
      Date.now = () => baseClock + (OrigDate.now() - realStart);
    }

    if (typeof cfg.randomSeed === 'number') {
      let a = cfg.randomSeed >>> 0;
      Math.random = () => {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }
  })();`;
}

/**
 * Creates an isolated Playwright BrowserContext faithfully restoring viewport, UA, locale,
 * timezone, cookies, storage, and optional deterministic clock/randomness.
 */
export async function createReplayContext(
  browser: Browser,
  snapshot: EnvironmentSnapshot,
  options: ReplaySandboxOptions = {},
): Promise<CreatedReplayContext> {
  const initialUrl = rewriteUrlOrigin(snapshot.url, options.targetBaseUrl);
  let targetOrigin = 'http://localhost';
  try {
    targetOrigin = new URL(initialUrl).origin;
  } catch {
    // fallback
  }

  const context = await browser.newContext({
    viewport: snapshot.viewport,
    userAgent: snapshot.userAgent || undefined,
    locale: snapshot.locale || undefined,
    timezoneId: snapshot.timezone || undefined,
  });

  if (snapshot.cookies.length > 0) {
    const pwCookies = rewriteCookiesForTarget(
      snapshot.cookies,
      snapshot.url,
      options.targetBaseUrl,
    );
    if (pwCookies.length > 0) {
      await context.addCookies(pwCookies);
    }
  }

  const initScript = buildInitSandboxScript(snapshot, targetOrigin, options);
  await context.addInitScript({ content: initScript });

  return { context, targetOrigin, initialUrl };
}
