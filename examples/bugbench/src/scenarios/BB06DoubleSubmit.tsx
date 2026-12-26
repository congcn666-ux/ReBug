import { useRef, useState } from 'react';
import type { BugMode } from './BB01SearchRace.js';

export function BB06DoubleSubmit({ mode }: { mode: BugMode }) {
  const [balance, setBalance] = useState(1000);
  const [submitting, setSubmitting] = useState(false);
  const [submitCount, setSubmitCount] = useState(0);
  const [statusBanner, setStatusBanner] = useState('状态正常');
  const [logs, setLogs] = useState<string[]>([]);
  const seqRef = useRef(0);
  const lockRef = useRef(false);
  const balanceRef = useRef(1000);

  const handleReset = () => {
    seqRef.current = 0;
    lockRef.current = false;
    balanceRef.current = 1000;
    setBalance(1000);
    setSubmitting(false);
    setSubmitCount(0);
    setStatusBanner('状态正常');
    setLogs([]);
  };

  const handleSubmit = async () => {
    if (mode === 'fixed' && lockRef.current) {
      return;
    }

    const seq = ++seqRef.current;
    lockRef.current = true;
    setSubmitting(true);
    setSubmitCount((c) => c + 1);
    setLogs((prev) => [...prev, `发出第 ${seq} 次扣款请求...`]);

    try {
      const res = await fetch('/api/submit-order', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ seq, amount: 200, balance: 1000 }),
      });
      const data = (await res.json()) as { seq: number; remainingBalance: number; delayMs: number };
      // BUG in buggy mode: rapid double click sends seq=1 (600ms -> 800) and seq=2 (100ms -> 600);
      // seq=2 lands first (600), then seq=1 lands last and bounces displayed balance back to 800!
      if (data.remainingBalance > balanceRef.current) {
        setStatusBanner(`异常：并发重复提交导致余额回弹错乱（¥${balanceRef.current} → ¥${data.remainingBalance}）`);
      }
      balanceRef.current = data.remainingBalance;
      setBalance(data.remainingBalance);
      setLogs((prev) => [
        ...prev,
        `收到第 ${data.seq} 次响应（延迟 ${data.delayMs}ms）-> 显示余额 ¥${data.remainingBalance}`,
      ]);
    } finally {
      if (mode === 'fixed') {
        lockRef.current = false;
        setSubmitting(false);
      } else {
        setSubmitting(false);
      }
    }
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">BB-06：高频连击提交状态错乱</h2>
        <p className="mt-1 text-sm text-slate-400">
          短时间连续点击「立即扣款 ¥200」两次。<code>buggy</code> 态未做防重锁且按乱序响应覆写状态，
          导致发出 2 次扣款请求但界面余额被晚返回的旧响应回弹错乱。
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-800 bg-slate-950/80 p-4">
        <div className="space-y-1">
          <div className="text-xs text-slate-400">账户当前余额</div>
          <div data-testid="bb06-balance" className="text-2xl font-bold font-mono text-emerald-400">
            ¥{balance}
          </div>
          <div data-testid="bb06-submit-count" className="text-xs font-mono text-amber-300">
            累计提交请求次数：{submitCount}
          </div>
          <div data-testid="bb06-status" className="text-xs font-medium text-rose-300">
            {statusBanner}
          </div>
        </div>

        <div className="flex gap-3">
          <button
            type="button"
            data-testid="bb06-submit-btn"
            disabled={mode === 'fixed' && submitting}
            onClick={handleSubmit}
            className="rounded-lg bg-sky-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {mode === 'fixed' && submitting ? '提交处理中...' : '立即扣款 ¥200'}
          </button>
          <button
            type="button"
            data-testid="bb06-reset-btn"
            onClick={handleReset}
            className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm text-slate-300 hover:bg-slate-700"
          >
            重置余额
          </button>
        </div>
      </div>

      <ul data-testid="bb06-logs" className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs font-mono text-slate-300">
        {logs.length === 0 ? (
          <li className="text-slate-500">暂无提交日志</li>
        ) : (
          logs.map((line, i) => <li key={i}>{line}</li>)
        )}
      </ul>
    </section>
  );
}
