import { describe, expect, it } from 'vitest';
import type { OracleStatus } from '@rebug/protocol';
import { ProbePool } from '../src/index.js';

describe('@rebug/engine ProbePool (Parallel Worker Pool + Early Cancellation + Cache + Budget)', () => {
  it('strictly bounds concurrency and triggers Early Cancellation on sibling probes upon first hit', async () => {
    const pool = new ProbePool({ concurrency: 3 });

    let active = 0;
    let maxActive = 0;
    const abortedIds: string[] = [];

    const candidates = ['c1', 'c2_winner', 'c3', 'c4', 'c5'];
    const result = await pool.runFirstHit(
      candidates,
      (c) => c,
      async (cand, signal): Promise<OracleStatus> => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          if (cand === 'c2_winner') {
            await new Promise((r) => setTimeout(r, 20));
            return 'REPRODUCED';
          }
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, 400);
            signal.addEventListener(
              'abort',
              () => {
                clearTimeout(timer);
                abortedIds.push(cand);
                resolve();
              },
              { once: true },
            );
          });
          return 'NOT_REPRODUCED';
        } finally {
          active -= 1;
        }
      },
      'REPRODUCED',
    );

    expect(result.hit).toBe('c2_winner');
    expect(maxActive).toBeLessThanOrEqual(3);
    // Sibling probes c1 and c3 must have been cancelled early!
    expect(abortedIds.length).toBeGreaterThanOrEqual(1);
    expect(pool.getStats().probesUsed).toBeLessThanOrEqual(3);
  });

  it('memoizes candidate keys with 100% cache hit and never re-evaluates cached sequences', async () => {
    const pool = new ProbePool({ concurrency: 2 });
    let calls = 0;

    const evalFn = async (cand: string): Promise<OracleStatus> => {
      calls += 1;
      return cand === 'hit' ? 'REPRODUCED' : 'NOT_REPRODUCED';
    };

    const r1 = await pool.runFirstHit(['miss1', 'miss2'], (c) => c, evalFn);
    expect(r1.hit).toBeNull();
    expect(calls).toBe(2);

    // Re-running identical misses hits cache with zero extra calls
    const r2 = await pool.runFirstHit(['miss1', 'miss2'], (c) => c, evalFn);
    expect(r2.hit).toBeNull();
    expect(calls).toBe(2);
    expect(pool.getStats().cacheHits).toBe(2);

    // Caching a REPRODUCED hit returns instantaneously on subsequent runs
    const r3 = await pool.runFirstHit(['hit'], (c) => c, evalFn);
    expect(r3.hit).toBe('hit');
    expect(calls).toBe(3);

    const r4 = await pool.runFirstHit(['miss1', 'hit'], (c) => c, evalFn);
    expect(r4.hit).toBe('hit');
    expect(calls).toBe(3);
  });

  it('enforces maxProbes budget cleanly without exceeding cap', async () => {
    const pool = new ProbePool({ concurrency: 1, maxProbes: 2 });
    let calls = 0;
    const res = await pool.runFirstHit(
      ['a', 'b', 'c', 'd'],
      (c) => c,
      async () => {
        calls += 1;
        return 'NOT_REPRODUCED';
      },
    );
    expect(res.hit).toBeNull();
    expect(res.budgetExhausted).toBe(true);
    expect(calls).toBe(2);
    expect(pool.getStats().probesUsed).toBe(2);
  });
});
