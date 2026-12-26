import { useEffect, useRef, useState } from 'react';

export type BugMode = 'buggy' | 'fixed';

interface SearchProduct {
  id: string;
  name: string;
  category: string;
  price: number;
}

export function BB01SearchRace({ mode }: { mode: BugMode }) {
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<SearchProduct[]>([]);
  const [lastQueryApplied, setLastQueryApplied] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!query.trim()) {
      setItems([]);
      setLastQueryApplied('');
      return;
    }

    if (mode === 'fixed') {
      abortRef.current?.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    fetch(`/api/search?q=${encodeURIComponent(query.trim())}`, {
      signal: mode === 'fixed' ? controller.signal : undefined,
    })
      .then((res) => res.json())
      .then((data: { query: string; items: SearchProduct[] }) => {
        if (mode === 'fixed' && controller.signal.aborted) return;
        // BUG in buggy mode: stale response ("苹果", 800ms) overwrites newer response ("苹果手机", 100ms)!
        setItems(data.items);
        setLastQueryApplied(data.query);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setLoading(false);
      });

    return () => {
      if (mode === 'fixed') {
        controller.abort();
      }
    };
  }, [query, mode]);

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-white">BB-01：搜索联想异步竞态覆盖</h2>
            <p className="mt-1 text-sm text-slate-400">
              先输入「苹果」（后端延迟 800ms），立即输入「苹果手机」（后端延迟 100ms）。
              <span className="text-amber-300">buggy 态</span>未取消旧请求，旧水果结果会覆盖手机结果。
            </p>
          </div>
          <span
            data-testid="bb01-applied-query"
            className="rounded-md border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-mono text-slate-300"
          >
            已渲染词：{lastQueryApplied || '—'}
          </span>
        </div>

        <div className="mt-4 flex gap-3">
          <input
            data-testid="search-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索商品（例如：苹果 -> 苹果手机）..."
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-4 py-2.5 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setQuery('')}
            className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700"
          >
            清空
          </button>
        </div>

        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between text-xs text-slate-400">
            <span>搜索结果列表</span>
            {loading && <span className="text-sky-400">请求中...</span>}
          </div>
          <ul
            data-testid="search-result-list"
            className="divide-y divide-slate-800 rounded-lg border border-slate-800 bg-slate-950/80"
          >
            {items.length === 0 ? (
              <li className="px-4 py-6 text-center text-sm text-slate-500">暂无搜索结果</li>
            ) : (
              items.map((item) => (
                <li key={item.id} className="flex items-center justify-between px-4 py-3 text-sm">
                  <div>
                    <div className="font-medium text-slate-100">{item.name}</div>
                    <div className="text-xs text-slate-400">{item.category}</div>
                  </div>
                  <span className="font-mono text-emerald-400">¥{item.price}</span>
                </li>
              ))
            )}
          </ul>
        </div>
      </div>
    </section>
  );
}
