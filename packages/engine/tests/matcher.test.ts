import { describe, expect, it } from 'vitest';
import type { NetworkRecord } from '@rebug/protocol';
import { RequestMatcher } from '../src/index.js';

function mkRec(
  id: string,
  method: string,
  url: string,
  startSeq: number,
  requestBody?: string,
  responseBody?: string,
): NetworkRecord {
  return {
    id,
    method,
    url,
    resourceType: 'fetch',
    requestHeaders: {},
    ...(requestBody !== undefined ? { requestBody } : {}),
    responseStatus: 200,
    ...(responseBody !== undefined ? { responseBody } : {}),
    startSeq,
    endSeq: startSeq + 1,
    startPerfTime: startSeq * 100,
    endPerfTime: startSeq * 100 + 50,
    durationMs: 50,
  };
}

describe('@rebug/engine RequestMatcher', () => {
  it('matches across different origins, reordered query params, and dynamic timestamp/nonce/traceId params', () => {
    const matcher = new RequestMatcher([
      mkRec('r1', 'GET', 'https://staging.shop.com/api/search?b=2&a=1&_t=11111&traceId=aaa', 1),
    ]);

    const hit = matcher.match({
      method: 'GET',
      url: 'http://localhost:5173/api/search?a=1&nonce=xyz&b=2&timestamp=99999',
    });
    expect(hit?.id).toBe('r1');
    expect(matcher.getRemaining()).toHaveLength(0);
  });

  it('never cross-matches distinct query values such as q=苹果 vs q=苹果手机', () => {
    const matcher = new RequestMatcher([
      mkRec('r_apple', 'GET', 'http://localhost:5173/api/search?q=%E8%8B%B9%E6%9E%9C', 1),
      mkRec('r_iphone', 'GET', 'http://localhost:5173/api/search?q=%E8%8B%B9%E6%9E%9C%E6%89%8B%E6%9C%BA', 2),
    ]);

    expect(
      matcher.match({ method: 'GET', url: 'http://localhost:5173/api/search?q=%E8%8B%B9%E6%9E%9C%E6%89%8B%E6%9C%BA' })
        ?.id,
    ).toBe('r_iphone');
    expect(
      matcher.match({ method: 'GET', url: 'http://localhost:5173/api/search?q=%E8%8B%B9%E6%9E%9C' })?.id,
    ).toBe('r_apple');
    expect(matcher.match({ method: 'GET', url: 'http://localhost:5173/api/search?q=other' })).toBeNull();
  });

  it('consumes identical repeated requests in strict FIFO order', () => {
    const matcher = new RequestMatcher([
      mkRec('poll_1', 'GET', 'http://localhost:5173/api/status', 1, undefined, '{"step":1}'),
      mkRec('poll_2', 'GET', 'http://localhost:5173/api/status', 3, undefined, '{"step":2}'),
      mkRec('poll_3', 'GET', 'http://localhost:5173/api/status', 5, undefined, '{"step":3}'),
    ]);

    expect(matcher.match({ method: 'GET', url: 'http://localhost:5173/api/status' })?.id).toBe('poll_1');
    expect(matcher.match({ method: 'GET', url: 'http://localhost:5173/api/status' })?.id).toBe('poll_2');
    expect(matcher.match({ method: 'GET', url: 'http://localhost:5173/api/status' })?.id).toBe('poll_3');
    expect(matcher.match({ method: 'GET', url: 'http://localhost:5173/api/status' })).toBeNull();
    expect(matcher.getConsumedCount()).toBe(3);

    matcher.reset();
    expect(matcher.getConsumedCount()).toBe(0);
    expect(matcher.match({ method: 'GET', url: 'http://localhost:5173/api/status' })?.id).toBe('poll_1');
  });

  it('matches POST JSON bodies regardless of key order and dynamic body fields, and falls back to base key when body differs', () => {
    const matcher = new RequestMatcher([
      mkRec('p1', 'POST', 'http://localhost:5173/api/submit', 1, '{"seq":1,"amount":200,"timestamp":100}'),
      mkRec('p2', 'POST', 'http://localhost:5173/api/submit', 2, '{"seq":2,"amount":200,"timestamp":200}'),
    ]);

    // Match p2 first with reordered JSON keys and different timestamp/requestId!
    const hit2 = matcher.match({
      method: 'POST',
      url: 'http://localhost:5173/api/submit',
      body: '{"amount":200,"requestId":"abc","seq":2,"timestamp":999}',
    });
    expect(hit2?.id).toBe('p2');

    // Fallback match p1 even if body field slightly differs
    const hit1 = matcher.match({
      method: 'POST',
      url: 'http://localhost:5173/api/submit',
      body: '{"amount":200,"seq":999}',
    });
    expect(hit1?.id).toBe('p1');
  });

  it('supports custom ignoreQueryParams and customNormalizeUrl hook', () => {
    const matcher = new RequestMatcher(
      [mkRec('c1', 'GET', 'http://localhost:5173/v1/api/items?sign=oldsig&cat=books', 1)],
      {
        ignoreQueryParams: ['sign'],
        customNormalizeUrl: (u) => u.replace('/v1/', '/v2/'),
      },
    );

    const hit = matcher.match({
      method: 'GET',
      url: 'http://localhost:5173/v2/api/items?cat=books&sign=newsig',
    });
    expect(hit?.id).toBe('c1');
  });
});
