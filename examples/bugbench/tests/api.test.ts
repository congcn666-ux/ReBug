import { describe, expect, it } from 'vitest';
import { createBugBenchApp } from '../server/app.js';

describe('@rebug/bugbench API (BB-01 & BB-02)', () => {
  it('counts backend calls separately from pages and preflight requests', async () => {
    let calls = 0;
    const app = createBugBenchApp({ onApiRequest: () => calls++ });
    await app.request('/bb01');
    await app.request('/api/health', { method: 'OPTIONS' });
    expect(calls).toBe(0);
    await app.request('/api/health');
    await app.request('/api/unknown');
    expect(calls).toBe(2);
  });

  it('returns asymmetric latencies and distinct item sets for BB-01 search queries', async () => {
    const app = createBugBenchApp({ delayScale: 0 });

    const r1 = await app.request('/api/search?q=%E8%8B%B9%E6%9E%9C'); // 苹果
    expect(r1.status).toBe(200);
    const body1 = (await r1.json()) as { query: string; delayMs: number; items: Array<{ name: string }> };
    expect(body1.delayMs).toBe(800);
    expect(body1.items.some((i) => i.name.includes('红富士苹果'))).toBe(true);

    const r2 = await app.request('/api/search?q=%E8%8B%B9%E6%9E%9C%E6%89%8B%E6%9C%BA'); // 苹果手机
    expect(r2.status).toBe(200);
    const body2 = (await r2.json()) as { query: string; delayMs: number; items: Array<{ name: string }> };
    expect(body2.delayMs).toBe(100);
    expect(body2.items.some((i) => i.name.includes('iPhone 17'))).toBe(true);
  });

  it('returns asymmetric latencies for BB-02 product details and 404 for unknown products', async () => {
    const app = createBugBenchApp({ delayScale: 0 });

    const rA = await app.request('/api/products/prod-a');
    expect(rA.status).toBe(200);
    const bodyA = (await rA.json()) as { id: string; delayMs: number; name: string };
    expect(bodyA.delayMs).toBe(700);
    expect(bodyA.name).toContain('降噪耳机');

    const rB = await app.request('/api/products/prod-b');
    expect(rB.status).toBe(200);
    const bodyB = (await rB.json()) as { id: string; delayMs: number; name: string };
    expect(bodyB.delayMs).toBe(100);
    expect(bodyB.name).toContain('机械键盘');

    const r404 = await app.request('/api/products/does-not-exist');
    expect(r404.status).toBe(404);
  });

  it('validates BB-05 privacy-order phone matching and BB-06 submit-order asymmetric delays', async () => {
    const app = createBugBenchApp({ delayScale: 0 });

    const rBad = await app.request('/api/privacy-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: 'invalid', amount: 199 }),
    });
    expect(rBad.status).toBe(400);

    const rOk = await app.request('/api/privacy-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '13800000001', amount: 199 }),
    });
    expect(rOk.status).toBe(200);
    const bodyOk = (await rOk.json()) as { matchedPhone: string; discount: number };
    expect(bodyOk.matchedPhone).toBe('13800000001');
    expect(bodyOk.discount).toBe(50);

    const rSub1 = await app.request('/api/submit-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seq: 1, amount: 200, balance: 1000 }),
    });
    const b1 = (await rSub1.json()) as { delayMs: number; remainingBalance: number };
    expect(b1.delayMs).toBe(600);
    expect(b1.remainingBalance).toBe(800);

    const rSub2 = await app.request('/api/submit-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ seq: 2, amount: 200, balance: 1000 }),
    });
    const b2 = (await rSub2.json()) as { delayMs: number; remainingBalance: number };
    expect(b2.delayMs).toBe(100);
    expect(b2.remainingBalance).toBe(600);
  });
});
