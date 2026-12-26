import { useState } from 'react';
import { BB01SearchRace, type BugMode } from './scenarios/BB01SearchRace.js';
import { BB02DetailSwitch } from './scenarios/BB02DetailSwitch.js';
import { BB03FormCrash } from './scenarios/BB03FormCrash.js';
import { BB04DirtyCache } from './scenarios/BB04DirtyCache.js';
import { BB05PrivacyOrder } from './scenarios/BB05PrivacyOrder.js';
import { BB06DoubleSubmit } from './scenarios/BB06DoubleSubmit.js';

type ScenarioId = 'bb01' | 'bb02' | 'bb03' | 'bb04' | 'bb05' | 'bb06';

const SCENARIOS: Array<{ id: ScenarioId; label: string }> = [
  { id: 'bb01', label: 'BB-01 搜索竞态' },
  { id: 'bb02', label: 'BB-02 详情串台' },
  { id: 'bb03', label: 'BB-03 长路径崩溃' },
  { id: 'bb04', label: 'BB-04 脏缓存崩溃' },
  { id: 'bb05', label: 'BB-05 隐私订单校验' },
  { id: 'bb06', label: 'BB-06 连击提交错乱' },
];

const VALID_SCENARIOS = new Set<string>(SCENARIOS.map((s) => s.id));

function readInitialMode(): BugMode {
  const param = new URLSearchParams(window.location.search).get('mode');
  return param === 'fixed' ? 'fixed' : 'buggy';
}

function readInitialScenario(): ScenarioId {
  const path = window.location.pathname.replace(/^\/+/, '').toLowerCase();
  if (VALID_SCENARIOS.has(path)) return path as ScenarioId;
  const param = new URLSearchParams(window.location.search).get('scenario')?.toLowerCase();
  if (param && VALID_SCENARIOS.has(param)) return param as ScenarioId;
  return 'bb01';
}

export function App() {
  const [mode, setMode] = useState<BugMode>(readInitialMode);
  const [scenario, setScenario] = useState<ScenarioId>(readInitialScenario);

  const switchMode = (next: BugMode) => {
    setMode(next);
    const url = new URL(window.location.href);
    url.searchParams.set('mode', next);
    window.history.replaceState({}, '', url.toString());
  };

  const switchScenario = (next: ScenarioId) => {
    setScenario(next);
    const url = new URL(window.location.href);
    url.pathname = `/${next}`;
    url.searchParams.set('mode', mode);
    window.history.pushState({}, '', url.toString());
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/90 px-6 py-4">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="rounded-lg bg-sky-600 px-2.5 py-1 text-sm font-bold tracking-tight text-white">
              ReBug
            </span>
            <div>
              <h1 className="text-base font-semibold text-white">BugBench 官方靶场（6 大典型场景）</h1>
              <p className="text-xs text-slate-400">确定性复现 / Delta Debugging 约简 / 修复验证标准靶场</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">当前模式：</span>
            <button
              type="button"
              data-testid="mode-buggy-btn"
              onClick={() => switchMode('buggy')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                mode === 'buggy'
                  ? 'bg-rose-600 text-white'
                  : 'border border-slate-700 bg-slate-800 text-slate-300'
              }`}
            >
              BUGGY 缺陷态
            </button>
            <button
              type="button"
              data-testid="mode-fixed-btn"
              onClick={() => switchMode('fixed')}
              className={`rounded-md px-3 py-1.5 text-xs font-semibold ${
                mode === 'fixed'
                  ? 'bg-emerald-600 text-white'
                  : 'border border-slate-700 bg-slate-800 text-slate-300'
              }`}
            >
              FIXED 修复态
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-6">
        <nav className="mb-6 flex flex-wrap gap-2" aria-label="靶场场景切换">
          {SCENARIOS.map((item) => (
            <button
              key={item.id}
              type="button"
              data-testid={`nav-${item.id}`}
              onClick={() => switchScenario(item.id)}
              className={`rounded-lg px-3.5 py-2 text-sm font-medium ${
                scenario === item.id
                  ? 'bg-slate-800 text-white ring-1 ring-sky-500'
                  : 'bg-slate-900 text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        {scenario === 'bb01' && <BB01SearchRace mode={mode} />}
        {scenario === 'bb02' && <BB02DetailSwitch mode={mode} />}
        {scenario === 'bb03' && <BB03FormCrash mode={mode} />}
        {scenario === 'bb04' && <BB04DirtyCache mode={mode} />}
        {scenario === 'bb05' && <BB05PrivacyOrder mode={mode} />}
        {scenario === 'bb06' && <BB06DoubleSubmit mode={mode} />}
      </main>
    </div>
  );
}
