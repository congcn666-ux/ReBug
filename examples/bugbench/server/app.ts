import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { readFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';

export interface BugBenchServerOptions {
  /** Scale factor applied to simulated network delays (e.g. 0.05 in unit tests). Default: 1 */
  delayScale?: number;
  /** Optional directory containing built Vite static assets (dist/) */
  staticDir?: string;
  /** Count calls at the server, independently of the replay or generated routes. */
  onApiRequest?: () => void;
}

interface SearchProduct {
  id: string;
  name: string;
  category: string;
  price: number;
}

const CATALOG: SearchProduct[] = [
  { id: 'p-apple-1', name: '红富士苹果 5kg 礼盒装', category: '水果生鲜', price: 59 },
  { id: 'p-apple-2', name: '青苹果 脆甜果园直发', category: '水果生鲜', price: 39 },
  { id: 'p-phone-1', name: 'iPhone 17 Pro 256GB 钛金属', category: '苹果手机', price: 8999 },
  { id: 'p-phone-2', name: 'iPhone 17 Air 128GB 星光色', category: '苹果手机', price: 6499 },
  { id: 'p-case-1', name: '苹果手机壳 MagSafe 磁吸透明款', category: '手机配件', price: 149 },
];

const PRODUCT_DETAILS: Record<
  string,
  { id: string; name: string; sku: string; price: number; stock: number; description: string; delayMs: number }
> = {
  'prod-a': {
    id: 'prod-a',
    name: '旗舰降噪耳机 Pro A',
    sku: 'SKU-AUDIO-A01',
    price: 1899,
    stock: 42,
    description: '48dB 深度主动降噪，支持空间音频与双设备无缝切换（模拟慢接口 700ms）。',
    delayMs: 700,
  },
  'prod-b': {
    id: 'prod-b',
    name: '机械键盘客制化套件 B',
    sku: 'SKU-KEYB-B02',
    price: 699,
    stock: 15,
    description: 'Gasket 结构热插拔三模连接，PBT 双色注塑键帽（模拟快接口 100ms）。',
    delayMs: 100,
  },
  'prod-c': {
    id: 'prod-c',
    name: '4K OLED 便携显示器 C',
    sku: 'SKU-DISP-C03',
    price: 2499,
    stock: 8,
    description: '100% DCI-P3 广色域，一线通 Type-C 供电（模拟中速接口 350ms）。',
    delayMs: 350,
  },
};

const MIME_MAP: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}

export function createBugBenchApp(options: BugBenchServerOptions = {}) {
  const app = new Hono();
  const delayScale = options.delayScale ?? 1;

  app.use('/api/*', cors());
  app.use('/api/*', async (_c, next) => {
    options.onApiRequest?.();
    await next();
  });

  app.get('/api/health', (c) => c.json({ ok: true, app: 'bugbench' }));

  /**
   * BB-01: Search autocomplete race endpoint.
   * Exact query "苹果" intentionally sleeps 800ms; "苹果手机" sleeps 100ms.
   */
  app.get('/api/search', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    const overrideDelay = c.req.query('delay');

    let delayMs = 200;
    if (overrideDelay !== undefined && Number.isFinite(Number(overrideDelay))) {
      delayMs = Math.max(0, Number(overrideDelay));
    } else if (q === '苹果') {
      delayMs = 800;
    } else if (q === '苹果手机') {
      delayMs = 100;
    } else if (q === '苹果手机壳') {
      delayMs = 60;
    }

    await sleep(Math.round(delayMs * delayScale));

    let items: SearchProduct[];
    if (!q) {
      items = CATALOG;
    } else if (q === '苹果') {
      items = CATALOG.filter((p) => p.category === '水果生鲜');
    } else if (q === '苹果手机') {
      items = CATALOG.filter((p) => p.category === '苹果手机');
    } else {
      const lower = q.toLowerCase();
      items = CATALOG.filter(
        (p) => p.name.toLowerCase().includes(lower) || p.category.toLowerCase().includes(lower),
      );
    }

    return c.json({
      query: q,
      delayMs,
      items,
    });
  });

  /**
   * BB-02: Product detail endpoint with asymmetric latency (prod-a: 700ms, prod-b: 100ms).
   */
  app.get('/api/products/:id', async (c) => {
    const id = c.req.param('id');
    const detail = PRODUCT_DETAILS[id];
    if (!detail) {
      return c.json({ error: 'Product not found' }, 404);
    }
    const overrideDelay = c.req.query('delay');
    const delayMs =
      overrideDelay !== undefined && Number.isFinite(Number(overrideDelay))
        ? Math.max(0, Number(overrideDelay))
        : detail.delayMs;

    await sleep(Math.round(delayMs * delayScale));

    return c.json({
      ...detail,
      servedAt: Date.now(),
    });
  });

  /**
   * BB-05: Privacy-sensitive order validation endpoint.
   * Echoes back matchedPhone so consistency-preserving pseudonymization is verified end-to-end.
   */
  app.post('/api/privacy-order', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      phone?: string;
      idCard?: string;
      email?: string;
      amount?: number;
    };
    const phone = String(body.phone ?? '').trim();
    const amount = Number(body.amount ?? 199);

    if (!/^1[3-9]\d{9}$/.test(phone)) {
      return c.json({ ok: false, error: '手机号格式不合法' }, 400);
    }

    await sleep(Math.round(80 * delayScale));

    return c.json({
      ok: true,
      matchedPhone: phone,
      originalAmount: amount,
      discount: 50,
      expectedFinalPrice: Math.max(0, amount - 50),
    });
  });

  /**
   * BB-06: Double-submit order endpoint with asymmetric latency (seq 1: 600ms -> 800, seq 2: 100ms -> 600).
   */
  app.post('/api/submit-order', async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      seq?: number;
      amount?: number;
      balance?: number;
      delay?: number;
    };
    const seq = Number(body.seq ?? 1);
    const amount = Number(body.amount ?? 200);
    const baseBalance = Number(body.balance ?? 1000);
    const delayMs =
      body.delay !== undefined && Number.isFinite(Number(body.delay))
        ? Math.max(0, Number(body.delay))
        : seq === 1
          ? 600
          : 100;

    await sleep(Math.round(delayMs * delayScale));

    const remainingBalance = Math.max(0, baseBalance - amount * seq);
    return c.json({
      ok: true,
      seq,
      deducted: amount,
      remainingBalance,
      delayMs,
    });
  });

  // Optional static asset + SPA fallback serving for E2E tests / standalone server
  if (options.staticDir) {
    const rootDir = resolve(options.staticDir);
    app.get('*', async (c) => {
      const reqPath = c.req.path === '/' ? '/index.html' : c.req.path;
      const safePath = resolve(join(rootDir, reqPath.replace(/^\/+/, '')));
      if (!safePath.startsWith(rootDir)) {
        return c.text('Forbidden', 403);
      }

      try {
        const content = await readFile(safePath);
        const mime = MIME_MAP[extname(safePath)] ?? 'application/octet-stream';
        return new Response(content, { status: 200, headers: { 'content-type': mime } });
      } catch {
        // SPA fallback to index.html
        const indexHtml = await readFile(join(rootDir, 'index.html'));
        return new Response(indexHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
    });
  }

  return app;
}
