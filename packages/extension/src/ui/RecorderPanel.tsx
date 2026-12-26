import { useCallback, useEffect, useState } from 'react';
import type {
  ExportBundleResponse,
  PrivacyPreviewResponse,
  TabStatusSummary,
  UiToBgRequest,
} from '../shared/messages.js';

const WINDOW_OPTIONS = [
  { label: '30 秒', ms: 30_000 },
  { label: '60 秒', ms: 60_000 },
  { label: '120 秒', ms: 120_000 },
  { label: '300 秒', ms: 300_000 },
];

function downloadBase64File(base64: string, filename: string): void {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function getActiveTabId(): Promise<number | null> {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  return tabs[0]?.id ?? null;
}

async function sendRpc<T>(req: UiToBgRequest): Promise<T> {
  return (await browser.runtime.sendMessage(req)) as T;
}

export function RecorderPanel({ mode }: { mode: 'popup' | 'sidepanel' }) {
  const [tabId, setTabId] = useState<number | null>(null);
  const [status, setStatus] = useState<TabStatusSummary | null>(null);
  const [title, setTitle] = useState('');
  const [whitelistText, setWhitelistText] = useState('');
  const [preview, setPreview] = useState<PrivacyPreviewResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string>('');

  const refresh = useCallback(async () => {
    const id = await getActiveTabId();
    setTabId(id);
    if (id === null) return;
    const res = await sendRpc<TabStatusSummary>({ type: 'get-status', tabId: id });
    setStatus(res);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 1500);
    return () => clearInterval(timer);
  }, [refresh]);

  const parsePrivacyOptions = () => {
    const whitelistKeys = whitelistText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return whitelistKeys.length > 0 ? { whitelistKeys } : undefined;
  };

  const toggleRecording = async () => {
    if (tabId === null || !status) return;
    const next = await sendRpc<TabStatusSummary>({
      type: 'set-recording',
      tabId,
      recording: !status.recording,
    });
    setStatus(next);
  };

  const changeWindowMs = async (ms: number) => {
    if (tabId === null) return;
    const next = await sendRpc<TabStatusSummary>({
      type: 'set-window-ms',
      tabId,
      windowMs: ms,
    });
    setStatus(next);
  };

  const clearBuffer = async () => {
    if (tabId === null) return;
    const next = await sendRpc<TabStatusSummary>({ type: 'clear-buffer', tabId });
    setStatus(next);
    setPreview(null);
    setToast('缓冲已清空');
  };

  const launchPicker = async () => {
    if (tabId === null) return;
    await sendRpc({ type: 'start-picker', tabId });
    if (mode === 'popup') {
      window.close();
    } else {
      setToast('请在页面中点击出现异常的区域');
    }
  };

  const runPreview = async () => {
    if (tabId === null) return;
    setBusy(true);
    try {
      const res = await sendRpc<PrivacyPreviewResponse>({
        type: 'preview-privacy',
        tabId,
        privacy: parsePrivacyOptions(),
      });
      setPreview(res);
      setToast(`本地脱敏扫描完成：共替换 ${res.report.totalReplacements} 处敏感信息`);
    } finally {
      setBusy(false);
    }
  };

  const runExport = async () => {
    if (tabId === null) return;
    setBusy(true);
    try {
      const res = await sendRpc<ExportBundleResponse>({
        type: 'export-bundle',
        tabId,
        title: title.trim() || undefined,
        privacy: parsePrivacyOptions(),
      });
      downloadBase64File(res.base64, res.filename);
      setToast(`已导出 ${res.filename} (${(res.byteLength / 1024).toFixed(1)} KB)`);
    } finally {
      setBusy(false);
    }
  };

  const containerClass =
    mode === 'popup'
      ? 'w-[380px] max-h-[600px] overflow-y-auto bg-slate-950 text-slate-100 p-4 space-y-3'
      : 'min-h-screen bg-slate-950 text-slate-100 p-4 space-y-4';

  return (
    <div className={containerClass}>
      <header className="flex items-center justify-between border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <span className="rounded bg-sky-600 px-2 py-0.5 text-xs font-bold text-white">ReBug</span>
          <span className="text-sm font-semibold text-white">现场环形录制器</span>
        </div>
        <span
          className={`flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
            status?.recording
              ? 'bg-emerald-950 text-emerald-300 ring-1 ring-emerald-700/60'
              : 'bg-slate-800 text-slate-400'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              status?.recording ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
          {status?.recording ? '录制中' : '已暂停'}
        </span>
      </header>

      {/* Controls */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={toggleRecording}
          className="flex-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
        >
          {status?.recording ? '暂停录制' : '恢复录制'}
        </button>
        <select
          aria-label="环形缓冲窗口时长"
          value={status?.windowMs ?? 60_000}
          onChange={(e) => void changeWindowMs(Number(e.target.value))}
          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
        >
          {WINDOW_OPTIONS.map((opt) => (
            <option key={opt.ms} value={opt.ms}>
              缓冲 {opt.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={clearBuffer}
          className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
        >
          清空
        </button>
      </div>

      {/* Live Metrics */}
      <div className="grid grid-cols-4 gap-2 text-center">
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <div className="text-base font-bold font-mono text-white">{status?.actionCount ?? 0}</div>
          <div className="text-[11px] text-slate-400">交互</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <div className="text-base font-bold font-mono text-sky-400">
            {status?.networkCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-400">网络</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <div className="text-base font-bold font-mono text-rose-400">
            {status?.errorCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-400">异常</div>
        </div>
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
          <div className="text-base font-bold font-mono text-slate-300">
            {status?.epochCount ?? 0}
          </div>
          <div className="text-[11px] text-slate-400">检查点</div>
        </div>
      </div>

      {/* Bug Oracle Picker */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-300">Bug 异常标注（无报错场景）</span>
          {status?.oracle && (
            <span className="rounded bg-amber-950 px-2 py-0.5 text-[10px] font-mono text-amber-300">
              {status.oracle.kind}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={launchPicker}
          className="w-full rounded-lg border border-sky-600/60 bg-sky-950/50 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-900/50"
        >
          点选页面异常元素 (Element Picker)
        </button>
      </div>

      {/* Export & Local Privacy Audit */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 space-y-2.5">
        <div className="text-xs font-medium text-slate-300">本地脱敏审计与导出</div>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="可选：Bug 标题（如 search-race）"
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
        />
        <input
          type="text"
          value={whitelistText}
          onChange={(e) => setWhitelistText(e.target.value)}
          placeholder="可选：脱敏白名单键名（逗号分隔，如 sku, orderId）"
          className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
        />
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={runPreview}
            className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            预览脱敏结果
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={runExport}
            className="flex-1 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
          >
            导出 .rebug 包
          </button>
        </div>

        {preview && (
          <div className="mt-2 rounded-md border border-slate-800 bg-slate-950 p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
              <span className="text-emerald-400">
                已本地脱敏 {preview.report.totalReplacements} 处
              </span>
              {preview.inversionCount > 0 && (
                <span className="rounded bg-rose-950 px-1.5 py-0.5 text-rose-300">
                  检测到 {preview.inversionCount} 处竞态倒置
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {Object.entries(preview.report.hitsByCategory).map(([cat, count]) => (
                <span
                  key={cat}
                  className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-slate-300"
                >
                  {cat}: {count}
                </span>
              ))}
            </div>
            {preview.previewDiffs.length > 0 && (
              <ul className="max-h-28 space-y-1 overflow-y-auto text-[10px] font-mono text-slate-400">
                {preview.previewDiffs.slice(0, 12).map((d, idx) => (
                  <li key={idx} className="truncate">
                    <span className="text-slate-500">{d.fieldPath}</span>:{' '}
                    <span className="text-rose-300">{d.beforePreview}</span> →{' '}
                    <span className="text-emerald-300">{d.afterValue}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Live Feed for SidePanel */}
      {mode === 'sidepanel' && status && (
        <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 space-y-2">
          <div className="text-xs font-medium text-slate-300">最近事件流</div>
          <ul className="max-h-56 space-y-1 overflow-y-auto text-[11px] font-mono text-slate-400">
            {status.recentDiagnostics.map((d) => (
              <li key={d.id} className="text-rose-300">
                [#{d.seq} {d.kind}] {d.message}
              </li>
            ))}
            {status.recentActions.map((a) => (
              <li key={a.id}>
                [#{a.seq} {a.type}] {a.locator?.testId ?? a.locator?.cssSelector ?? a.url}
                {a.value ? ` = "${a.value}"` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}

      {toast && (
        <div className="rounded-md border border-sky-800/60 bg-sky-950/60 px-3 py-1.5 text-xs text-sky-200">
          {toast}
        </div>
      )}
    </div>
  );
}
