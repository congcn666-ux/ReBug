import { useEffect, useRef, useState } from 'react';
import type { BugMode } from './BB01SearchRace.js';

interface ProductDetail {
  id: string;
  name: string;
  sku: string;
  price: number;
  stock: number;
  description: string;
}

const PRODUCTS = [
  { id: 'prod-a', label: '商品 A（慢接口 700ms）' },
  { id: 'prod-b', label: '商品 B（快接口 100ms）' },
  { id: 'prod-c', label: '商品 C（中速 350ms）' },
];

export function BB02DetailSwitch({ mode }: { mode: BugMode }) {
  const [selectedId, setSelectedId] = useState<string>('prod-a');
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const reqSeqRef = useRef(0);

  const handleSelect = (id: string) => {
    setSelectedId(id);
    // Push SPA route update so navigation hook captures route transitions
    const url = new URL(window.location.href);
    url.searchParams.set('product', id);
    window.history.pushState({}, '', url.toString());
  };

  useEffect(() => {
    const mySeq = ++reqSeqRef.current;
    const controller = new AbortController();
    setLoading(true);

    fetch(`/api/products/${selectedId}`, {
      signal: mode === 'fixed' ? controller.signal : undefined,
    })
      .then((res) => res.json())
      .then((data: ProductDetail) => {
        if (mode === 'fixed' && (controller.signal.aborted || mySeq !== reqSeqRef.current)) {
          return;
        }
        // BUG in buggy mode: switching prod-a -> prod-b lets slow prod-a overwrite prod-b!
        setDetail(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setLoading(false);
      });

    return () => {
      if (mode === 'fixed') controller.abort();
    };
  }, [selectedId, mode]);

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <h2 className="text-lg font-semibold text-white">BB-02：详情页快速切换数据串台</h2>
        <p className="mt-1 text-sm text-slate-400">
          点击「商品 A」后立即切换至「商品 B」。<span className="text-amber-300">buggy 态</span>下，
          商品 A 的慢接口晚返回后会覆盖当前商品 B 的详情卡片。
        </p>

        <div className="mt-4 flex flex-wrap gap-2" role="tablist" aria-label="商品列表">
          {PRODUCTS.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={selectedId === p.id}
              data-testid={`select-${p.id}`}
              onClick={() => handleSelect(p.id)}
              className={`rounded-lg px-4 py-2 text-sm font-medium transition ${
                selectedId === p.id
                  ? 'bg-sky-600 text-white'
                  : 'border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div
          data-testid="product-detail-card"
          className="mt-4 rounded-lg border border-slate-800 bg-slate-950/90 p-5"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-mono text-slate-400">
              当前选中路由 ID: <strong data-testid="selected-product-id">{selectedId}</strong>
            </span>
            {loading && <span className="text-xs text-sky-400">加载详情中...</span>}
          </div>

          {detail ? (
            <div className="mt-3 space-y-2">
              <div className="flex items-baseline justify-between">
                <h3 data-testid="detail-title" className="text-xl font-bold text-white">
                  {detail.name}
                </h3>
                <span className="font-mono text-lg text-emerald-400">¥{detail.price}</span>
              </div>
              <div className="text-xs font-mono text-slate-400">
                SKU: {detail.sku} · 库存: {detail.stock}
              </div>
              <p className="text-sm text-slate-300">{detail.description}</p>
            </div>
          ) : (
            <div className="py-8 text-center text-sm text-slate-500">正在加载商品信息...</div>
          )}
        </div>
      </div>
    </section>
  );
}
