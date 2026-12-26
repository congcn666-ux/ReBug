import { describe, expect, it } from 'vitest';
import type { EnvironmentSnapshot, LocatorBundle } from '@rebug/protocol';
import {
  buildInitSandboxScript,
  buildLocatorCandidates,
  rewriteCookiesForTarget,
  rewriteUrlOrigin,
} from '../src/index.js';

describe('@rebug/engine Replay Sandbox & Locator Resolution helpers', () => {
  it('rewrites origin cleanly and applies targetBaseUrl query overrides (e.g. ?mode=fixed)', () => {
    expect(
      rewriteUrlOrigin(
        'https://staging.example.com/bb01?mode=buggy&tab=1#top',
        'http://127.0.0.1:4174',
      ),
    ).toBe('http://127.0.0.1:4174/bb01?mode=buggy&tab=1#top');

    expect(
      rewriteUrlOrigin(
        'https://staging.example.com/bb01?mode=buggy&tab=1',
        'http://127.0.0.1:4174?mode=fixed',
      ),
    ).toBe('http://127.0.0.1:4174/bb01?mode=fixed&tab=1');
  });

  it('adapts cookies for http:// localhost target by stripping Secure flag', () => {
    const adapted = rewriteCookiesForTarget(
      [
        {
          name: 'sid',
          value: 'rebug_cookie_001',
          domain: 'staging.example.com',
          path: '/',
          httpOnly: true,
          secure: true,
          sameSite: 'Lax',
        },
      ],
      'https://staging.example.com/bb01',
      'http://127.0.0.1:4174',
    );
    expect(adapted).toHaveLength(1);
    expect(adapted[0]?.url).toBe('http://127.0.0.1:4174/');
    expect(adapted[0]?.secure).toBe(false);
    expect(adapted[0]?.httpOnly).toBe(true);
  });

  it('generates init script seeding storage and optional deterministic clock/random', () => {
    const snap: EnvironmentSnapshot = {
      id: 'chk_1',
      baseSeq: 0,
      url: 'http://127.0.0.1:4174/bb04',
      viewport: { width: 1280, height: 720 },
      userAgent: 'Chrome',
      locale: 'zh-CN',
      timezone: 'Asia/Shanghai',
      localStorage: { rebug_cart_v1: '{"version":1,"legacyItems":[]}' },
      sessionStorage: { s: '1' },
      cookies: [],
      initialClock: 1700000000000,
    };

    const script = buildInitSandboxScript(snap, 'http://127.0.0.1:4174', {
      deterministicClock: true,
      deterministicRandomSeed: 42,
    });
    expect(script).toContain('rebug_cart_v1');
    expect(script).toContain('1700000000000');
    expect(script).toContain('Math.random');
  });

  it('ranks multi-strategy locator candidates in strict stability order', () => {
    const bundle: LocatorBundle = {
      tagName: 'button',
      testId: 'submit-btn',
      role: { role: 'button', name: '确认结算' },
      id: 'checkout-btn',
      cssSelector: 'button.submit-btn',
      xpath: '//button[@id="checkout-btn"]',
      text: '确认结算',
    };
    const candidates = buildLocatorCandidates(bundle);
    expect(candidates.map((c) => c.strategy)).toEqual([
      'testId',
      'role',
      'id',
      'css',
      'xpath',
      'text',
    ]);
  });
});
