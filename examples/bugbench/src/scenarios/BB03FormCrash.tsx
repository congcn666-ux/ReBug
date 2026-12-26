import { useState } from 'react';
import type { BugMode } from './BB01SearchRace.js';

type TabId = 'overview' | 'filter' | 'sort' | 'checkout';

interface PromoRule {
  code: string;
  tier?: { discount: number };
}

export function BB03FormCrash({ mode }: { mode: BugMode }) {
  const [tab, setTab] = useState<TabId>(() => {
    const saved = sessionStorage.getItem('bb03.tab');
    return saved === 'filter' || saved === 'sort' || saved === 'checkout' ? saved : 'overview';
  });
  const [filterBrand, setFilterBrand] = useState('all');
  const [sortBy, setSortBy] = useState('default');
  const [note, setNote] = useState('');
  const [shipping, setShipping] = useState<'standard' | 'express'>('standard');
  const [coupon, setCoupon] = useState<string>('NONE');
  const [needInvoice, setNeedInvoice] = useState(false);
  const [resultText, setResultText] = useState<string>('');

  const handleCheckout = () => {
    // Only the specific 3-way combination (express + VIP99 + invoice) hits the unguarded branch
    const promoRule: PromoRule =
      shipping === 'express' && coupon === 'VIP99' && needInvoice
        ? { code: 'VIP99', tier: undefined }
        : { code: coupon, tier: { discount: coupon === 'SAVE10' ? 10 : 0 } };

    if (mode === 'buggy') {
      // Throw asynchronously outside React's event try/catch if needed, AND synchronously
      if (!promoRule.tier) {
        const crash = () => {
          // Deliberate TypeError: Cannot read properties of undefined (reading 'discount')
          const discount = (promoRule.tier as unknown as { discount: number }).discount;
          setResultText(`结算成功，立减 ¥${discount}`);
        };
        queueMicrotask(crash);
        return;
      }
      setResultText(`结算成功，立减 ¥${promoRule.tier.discount}`);
      return;
    }

    const safeDiscount = promoRule.tier?.discount ?? 0;
    setResultText(`结算成功（已安全兼容空档位），实付 ¥${299 - safeDiscount}`);
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">BB-03：多步表单深层长路径崩溃（Delta Debugging 靶场）</h2>
        <p className="mt-1 text-sm text-slate-400">
          可在「概览 / 筛选 / 排序」中任意执行数十步噪音操作，仅当进入「结算配置」勾选
          <strong className="text-amber-300"> 加急配送 + 优惠券 VIP99 + 需要电子发票</strong> 并点击结算时，
          <code>buggy</code> 态抛出未捕获 <code>TypeError</code>。
        </p>
      </div>

      <div className="flex flex-wrap gap-2" role="tablist">
        {(
          [
            ['overview', '商品概览'],
            ['filter', '多维筛选'],
            ['sort', '排序选项'],
            ['checkout', '结算配置'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            data-testid={`bb03-tab-${id}`}
            onClick={() => {
              sessionStorage.setItem('bb03.tab', id);
              setTab(id);
            }}
            className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
              tab === id
                ? 'bg-sky-600 text-white'
                : 'border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 space-y-3">
          <p className="text-sm text-slate-300">浏览商品介绍并填写备注（噪音操作区域，不影响崩溃条件）：</p>
          <input
            type="text"
            placeholder="填写订单备注..."
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
          />
        </div>
      )}

      {tab === 'filter' && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 flex flex-wrap gap-2">
          {['all', 'apple', 'sony', 'keychron', 'dell'].map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setFilterBrand(b)}
              className={`rounded-md px-3 py-1.5 text-xs ${
                filterBrand === b ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'
              }`}
            >
              品牌：{b}
            </button>
          ))}
        </div>
      )}

      {tab === 'sort' && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-4 flex flex-wrap gap-2">
          {['default', 'price-asc', 'price-desc', 'sales'].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSortBy(s)}
              className={`rounded-md px-3 py-1.5 text-xs ${
                sortBy === s ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'
              }`}
            >
              排序：{s}
            </button>
          ))}
        </div>
      )}

      {tab === 'checkout' && (
        <div className="rounded-lg border border-slate-800 bg-slate-950/80 p-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="bb03-shipping" className="block text-xs text-slate-400 mb-1">
                配送方式
              </label>
              <select
                id="bb03-shipping"
                data-testid="bb03-shipping"
                value={shipping}
                onChange={(e) => setShipping(e.target.value as 'standard' | 'express')}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
              >
                <option value="standard">标准快递（免运费）</option>
                <option value="express">加急次日达（Express）</option>
              </select>
            </div>

            <div>
              <label htmlFor="bb03-coupon" className="block text-xs text-slate-400 mb-1">
                优惠券代码
              </label>
              <select
                id="bb03-coupon"
                data-testid="bb03-coupon"
                value={coupon}
                onChange={(e) => setCoupon(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white"
              >
                <option value="NONE">不使用优惠券</option>
                <option value="SAVE10">SAVE10（满减 ¥10）</option>
                <option value="VIP99">VIP99（内测专属券）</option>
              </select>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-200">
            <input
              data-testid="bb03-invoice"
              type="checkbox"
              checked={needInvoice}
              onChange={(e) => setNeedInvoice(e.target.checked)}
              className="h-4 w-4 rounded border-slate-600 bg-slate-900"
            />
            需要电子增值税发票
          </label>

          <div className="flex items-center gap-4">
            <button
              type="button"
              data-testid="bb03-checkout-btn"
              onClick={handleCheckout}
              className="rounded-lg bg-sky-600 px-5 py-2 text-sm font-semibold text-white hover:bg-sky-500"
            >
              确认结算
            </button>
            {resultText && (
              <span data-testid="bb03-result" className="text-sm text-emerald-400">
                {resultText}
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
