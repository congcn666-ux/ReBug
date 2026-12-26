import { useState, type FormEvent } from 'react';
import type { BugMode } from './BB01SearchRace.js';

const CN_ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2] as const;
const CN_ID_CHECKS = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2'] as const;

function validateIdCard(val: string): boolean {
  if (!/^[1-8]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(val)) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(val[i]) * CN_ID_WEIGHTS[i]!;
  return val[17]!.toUpperCase() === CN_ID_CHECKS[sum % 11];
}

export function BB05PrivacyOrder({ mode }: { mode: BugMode }) {
  const [phone, setPhone] = useState('');
  const [idCard, setIdCard] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [amount, setAmount] = useState('199');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');

    if (!/^1[3-9]\d{9}$/.test(phone.trim())) {
      setErrorMsg('请输入合法的 11 位中国大陆手机号');
      return;
    }
    if (!validateIdCard(idCard.trim())) {
      setErrorMsg('身份证号未通过 GB 11643 校验码验证');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMsg('请输入合法邮箱地址');
      return;
    }

    const res = await fetch('/api/privacy-order', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        phone: phone.trim(),
        idCard: idCard.trim(),
        email: email.trim(),
        password,
        amount: Number(amount),
      }),
    });

    const data = (await res.json()) as {
      ok: boolean;
      matchedPhone?: string;
      originalAmount?: number;
      discount?: number;
      error?: string;
    };

    if (!res.ok || !data.ok) {
      setErrorMsg(data.error ?? '订单校验失败');
      return;
    }

    if (data.matchedPhone !== phone.trim()) {
      setErrorMsg('返回手机号与当前表单输入不一致，拒绝结算');
      return;
    }

    const orig = data.originalAmount ?? Number(amount);
    const disc = data.discount ?? 50;
    // BUG in buggy mode: at boundary amount === 199, mistakenly ADDS discount instead of subtracting!
    const finalPrice = mode === 'buggy' && orig === 199 ? orig + disc : Math.max(0, orig - disc);
    setStatusMsg(`订单校验通过（${data.matchedPhone}），应付总额：¥${finalPrice}`);
  };

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-white">BB-05：含隐私数据的订单边界异常（一致性脱敏靶场）</h2>
        <p className="mt-1 text-sm text-slate-400">
          表单强校验手机号与 GB 11643 身份证号，且校验后端返回的 <code>matchedPhone</code> 与输入完全一致。
          金额为 <code>199</code> 时，<code>buggy</code> 态错误地将 ¥50 优惠加上而非减去（得出 ¥249）。
        </p>
      </div>

      <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="bb05-phone" className="block text-xs text-slate-400 mb-1">
            手机号
          </label>
          <input
            id="bb05-phone"
            data-testid="bb05-phone"
            type="text"
            placeholder="例如 13912345678"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label htmlFor="bb05-idcard" className="block text-xs text-slate-400 mb-1">
            身份证号（18 位校验）
          </label>
          <input
            id="bb05-idcard"
            data-testid="bb05-idcard"
            type="text"
            placeholder="例如 11010119900101001X"
            value={idCard}
            onChange={(e) => setIdCard(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label htmlFor="bb05-email" className="block text-xs text-slate-400 mb-1">
            电子邮箱
          </label>
          <input
            id="bb05-email"
            data-testid="bb05-email"
            type="email"
            placeholder="alice@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label htmlFor="bb05-password" className="block text-xs text-slate-400 mb-1">
            支付密码（L1 源头屏蔽）
          </label>
          <input
            id="bb05-password"
            data-testid="bb05-password"
            type="password"
            placeholder="输入测试密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label htmlFor="bb05-amount" className="block text-xs text-slate-400 mb-1">
            订单原价（满减 ¥50）
          </label>
          <input
            id="bb05-amount"
            data-testid="bb05-amount"
            type="number"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div className="flex items-end">
          <button
            type="submit"
            data-testid="bb05-submit-btn"
            className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-500"
          >
            提交隐私订单校验
          </button>
        </div>
      </form>

      {errorMsg && (
        <div data-testid="bb05-error" className="rounded-lg border border-rose-700/60 bg-rose-950/50 px-4 py-2 text-sm text-rose-300">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div data-testid="bb05-final-price" className="rounded-lg border border-emerald-700/60 bg-emerald-950/40 px-4 py-2 text-sm text-emerald-300">
          {statusMsg}
        </div>
      )}
    </section>
  );
}
