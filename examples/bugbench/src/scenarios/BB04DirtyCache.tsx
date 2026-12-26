import { useState } from 'react';
import type { BugMode } from './BB01SearchRace.js';

const STORAGE_KEY = 'rebug_cart_v1';

interface ModernCart {
  version: 2;
  items: Array<{ sku: string; title: string; pricing: { total: number; currency: string } }>;
}

interface LegacyCart {
  version: 1;
  legacyItems: Array<{ sku: string; price?: number }>;
}

export function BB04DirtyCache({ mode }: { mode: BugMode }) {
  const [summary, setSummary] = useState<string>('尚未读取本地购物车缓存');
  const [cacheSnapshot, setCacheSnapshot] = useState<string>(
    () => window.localStorage.getItem(STORAGE_KEY) ?? '(空)',
  );

  const injectLegacyCache = () => {
    const dirty: LegacyCart = {
      version: 1,
      legacyItems: [
        { sku: 'LEGACY-HEADSET-01', price: 399 },
        { sku: 'LEGACY-CABLE-02', price: 49 },
      ],
    };
    const raw = JSON.stringify(dirty);
    window.localStorage.setItem(STORAGE_KEY, raw);
    setCacheSnapshot(raw);
    setSummary('已写入旧版 Schema 脏缓存，点击「加载结算购物车」触发问题');
  };

  const resetCache = () => {
    window.localStorage.removeItem(STORAGE_KEY);
    setCacheSnapshot('(空)');
    setSummary('缓存已清空');
  };

  const openCartCheckout = () => {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      setSummary('购物车为空（0 件商品）');
      return;
    }

    const parsed = JSON.parse(raw) as Partial<Omit<ModernCart, 'version'>> &
      Partial<Omit<LegacyCart, 'version'>> & { version?: number };
    if (mode === 'buggy') {
      // Assumes modern schema without migration -> throws TypeError on legacy localStorage!
      if (!Array.isArray(parsed.items)) {
        queueMicrotask(() => {
          const total = (parsed as ModernCart).items.reduce((acc, it) => acc + it.pricing.total, 0);
          setSummary(`合计 ¥${total}`);
        });
        return;
      }
      const total = parsed.items.reduce((acc, it) => acc + it.pricing.total, 0);
      setSummary(`购物车共 ${parsed.items.length} 件商品，合计 ¥${total}`);
      return;
    }

    // Fixed mode: migrate legacy v1 cart gracefully
    const modernItems = Array.isArray(parsed.items)
      ? parsed.items
      : (parsed.legacyItems ?? []).map((old) => ({
          sku: old.sku,
          title: `迁移商品 ${old.sku}`,
          pricing: { total: old.price ?? 0, currency: 'CNY' },
        }));

    const total = modernItems.reduce((acc, it) => acc + it.pricing.total, 0);
    setSummary(`已兼容迁移 ${modernItems.length} 件旧缓存商品，合计 ¥${total}`);
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">BB-04：本地脏缓存导致结算崩溃（环境快照靶场）</h2>
        <p className="mt-1 text-sm text-slate-400">
          当 <code>localStorage[&quot;{STORAGE_KEY}&quot;]</code> 残留旧版 Schema 时，
          <code>buggy</code> 态点击加载结算将直接抛出未捕获 <code>TypeError</code>。
        </p>
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          data-testid="inject-dirty-cache-btn"
          onClick={injectLegacyCache}
          className="rounded-lg border border-amber-600/60 bg-amber-950/50 px-4 py-2 text-sm text-amber-200 hover:bg-amber-900/50"
        >
          注入旧版脏缓存
        </button>
        <button
          type="button"
          data-testid="open-cart-checkout-btn"
          onClick={openCartCheckout}
          className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
        >
          加载结算购物车
        </button>
        <button
          type="button"
          data-testid="reset-cache-btn"
          onClick={resetCache}
          className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-300 hover:bg-slate-700"
        >
          清空缓存
        </button>
      </div>

      <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-4 space-y-2">
        <div className="text-xs font-mono text-slate-400">当前 localStorage[{STORAGE_KEY}]：</div>
        <pre className="overflow-x-auto rounded bg-slate-900 p-2 text-xs text-slate-300">{cacheSnapshot}</pre>
        <div data-testid="bb04-summary" className="pt-2 text-sm font-medium text-emerald-400">
          {summary}
        </div>
      </div>
    </section>
  );
}
