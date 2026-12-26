import { useLayoutEffect, useState } from 'react';
import type { ExportBundleResponse, PrivacyPreviewResponse } from '../shared/messages.js';
import { useRecorder } from './useRecorder.js';
import {
  readExtLanguagePref,
  resolveExtLocale,
  saveExtLanguagePref,
  type ExtLanguagePref,
  type ExtLocale,
} from '../shared/i18n.js';

const STRINGS: Record<
  ExtLocale,
  {
    unavailable: string;
    failed: string;
    changed: string;
    connecting: string;
    retry: string;
    subtitle: string;
    recording: string;
    paused: string;
    pause: string;
    resume: string;
    bufferAria: string;
    bufferOpt: (sec: number) => string;
    clear: string;
    clearedToast: string;
    actions: string;
    network: string;
    errors: string;
    checkpoints: string;
    oracleHeading: string;
    pickBtn: string;
    pickToast: string;
    exportHeading: string;
    titlePlaceholder: string;
    whitelistPlaceholder: string;
    previewBtn: string;
    exportBtn: string;
    previewToast: (n: number) => string;
    exportToast: (name: string, kb: string) => string;
    redactedCount: (n: number) => string;
    inversionsCount: (n: number) => string;
    recentFeed: string;
    langAria: string;
    langAuto: string;
  }
> = {
  en: {
    unavailable:
      'Recorder unavailable. Open a regular web page or reload it after installing ReBug.',
    failed: 'Operation failed. Try again.',
    changed: 'The page changed. Check the current recording.',
    connecting: 'Connecting…',
    retry: 'Retry',
    subtitle: 'Ring Buffer Recorder',
    recording: 'Recording',
    paused: 'Paused',
    pause: 'Pause',
    resume: 'Resume',
    bufferAria: 'Ring buffer window duration',
    bufferOpt: (sec) => `Window ${sec}s`,
    clear: 'Clear',
    clearedToast: 'Buffer cleared',
    actions: 'Actions',
    network: 'Network',
    errors: 'Errors',
    checkpoints: 'Checkpoints',
    oracleHeading: 'Bug Oracle (non-throwing bugs)',
    pickBtn: 'Pick Buggy Element (Element Picker)',
    pickToast: 'Click the buggy element on the page',
    exportHeading: 'Local Redaction & Export',
    titlePlaceholder: 'Optional: bug title (e.g. search-race)',
    whitelistPlaceholder: 'Optional: whitelist keys (comma-separated, e.g. sku, orderId)',
    previewBtn: 'Preview Redaction',
    exportBtn: 'Export .rebug',
    previewToast: (n) => `Local redaction scan complete: ${n} items replaced`,
    exportToast: (name, kb) => `Exported ${name} (${kb} KB)`,
    redactedCount: (n) => `${n} items redacted locally`,
    inversionsCount: (n) => `${n} race inversion(s) detected`,
    recentFeed: 'Recent Event Stream',
    langAria: 'Language',
    langAuto: 'Auto',
  },
  'zh-CN': {
    unavailable: '此页面无法录制。请打开普通网页，安装扩展后请刷新网页。',
    failed: '操作失败，请重试。',
    changed: '页面已切换，请核对当前录制。',
    connecting: '正在连接…',
    retry: '重试',
    subtitle: '现场环形录制器',
    recording: '录制中',
    paused: '已暂停',
    pause: '暂停录制',
    resume: '恢复录制',
    bufferAria: '环形缓冲窗口时长',
    bufferOpt: (sec) => `缓冲 ${sec} 秒`,
    clear: '清空',
    clearedToast: '缓冲已清空',
    actions: '交互',
    network: '网络',
    errors: '异常',
    checkpoints: '检查点',
    oracleHeading: 'Bug 异常标注（无报错场景）',
    pickBtn: '点选页面异常元素 (Element Picker)',
    pickToast: '请在页面中点击出现异常的区域',
    exportHeading: '本地脱敏审计与导出',
    titlePlaceholder: '可选：Bug 标题（如 search-race）',
    whitelistPlaceholder: '可选：脱敏白名单键名（逗号分隔，如 sku, orderId）',
    previewBtn: '预览脱敏结果',
    exportBtn: '导出 .rebug 包',
    previewToast: (n) => `本地脱敏扫描完成：共替换 ${n} 处敏感信息`,
    exportToast: (name, kb) => `已导出 ${name} (${kb} KB)`,
    redactedCount: (n) => `已本地脱敏 ${n} 处`,
    inversionsCount: (n) => `检测到 ${n} 处竞态倒置`,
    recentFeed: '最近事件流',
    langAria: '语言设置',
    langAuto: '自动',
  },
};

const WINDOW_SECONDS = [30, 60, 120, 300];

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

export function RecorderPanel({ mode }: { mode: 'popup' | 'sidepanel' }) {
  const [langPref, setLangPref] = useState<ExtLanguagePref>(() => readExtLanguagePref());
  const locale = resolveExtLocale(langPref);
  const t = STRINGS[locale];
  const { status, run, busy, error, refresh } = useRecorder();
  const tabId = status?.tabId;
  const [title, setTitle] = useState('');
  const [whitelistText, setWhitelistText] = useState('');
  const [preview, setPreview] = useState<PrivacyPreviewResponse | null>(null);
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [toast, setToast] = useState<string>('');

  useLayoutEffect(() => {
    setScreenshot(null);
    setTitle('');
    setWhitelistText('');
    setToast('');
    setPreview(null);
  }, [tabId, status?.documentKey]);

  useLayoutEffect(() => {
    if (preview && preview.revision !== status?.revision) {
      setPreview(null);
      setToast('');
    }
  }, [preview, status?.revision]);

  const parsePrivacyOptions = () => {
    const whitelistKeys = whitelistText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return whitelistKeys.length > 0 ? { whitelistKeys } : undefined;
  };

  const toggleRecording = () =>
    status &&
    run(
      {
        type: 'set-recording',
        tabId: status.tabId,
        recording: !status.recording,
      },
      () => setToast(''),
    );

  const changeWindowMs = (windowMs: number) =>
    status &&
    run(
      {
        type: 'set-window-ms',
        tabId: status.tabId,
        windowMs,
      },
      () => setToast(''),
    );

  const clearBuffer = () =>
    status &&
    run({ type: 'clear-buffer', tabId: status.tabId }, () => {
      setPreview(null);
      setToast(t.clearedToast);
    });

  const launchPicker = () =>
    status &&
    run({ type: 'start-picker', tabId: status.tabId, locale }, () => {
      if (mode === 'popup') window.close();
      else setToast(t.pickToast);
    });

  const runPreview = () =>
    status &&
    run<PrivacyPreviewResponse>(
      {
        type: 'preview-privacy',
        title: title.trim() || undefined,
        tabId: status.tabId,
        privacy: parsePrivacyOptions(),
      },
      (res) => {
        setPreview(res);
        setToast(t.previewToast(res.report.totalReplacements));
      },
    );

  const runExport = () =>
    status &&
    run<ExportBundleResponse>(
      {
        type: 'export-bundle',
        screenshotKey: screenshot && status.screenshotKey === screenshot ? screenshot : undefined,
        tabId: status.tabId,
        title: title.trim() || undefined,
        privacy: parsePrivacyOptions(),
      },
      (res) => {
        downloadBase64File(res.base64, res.filename);
        setToast(t.exportToast(res.filename, (res.byteLength / 1024).toFixed(1)));
      },
    );

  const containerClass =
    mode === 'popup'
      ? 'w-[380px] max-h-[600px] overflow-y-auto bg-slate-950 text-slate-100 p-4 space-y-3'
      : 'min-h-screen bg-slate-950 text-slate-100 p-4 space-y-4';

  return (
    <div className={containerClass}>
      <header className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <span className="rounded bg-sky-600 px-2 py-0.5 text-xs font-bold text-white">ReBug</span>
          <span className="truncate text-sm font-semibold text-white">{t.subtitle}</span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <select
            aria-label={t.langAria}
            value={langPref}
            onChange={(e) => {
              const next = e.target.value as ExtLanguagePref;
              setLangPref(next);
              saveExtLanguagePref(next);
            }}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[11px] text-slate-200"
          >
            <option value="system">{t.langAuto}</option>
            <option value="en">EN</option>
            <option value="zh-CN">中文</option>
          </select>
          <span
            className={`flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${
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
            {!status ? '—' : status.recording ? t.recording : t.paused}
          </span>
        </div>
      </header>

      {error && (
        <div role="alert" className="text-sm text-amber-200">
          {t[error]}{' '}
          {!status && (
            <button type="button" className="underline" onClick={refresh}>
              {t.retry}
            </button>
          )}
        </div>
      )}
      {!status && !error && <div role="status">{t.connecting}</div>}
      {status && (
        <fieldset disabled={busy} className="min-w-0 space-y-3">
          {/* Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleRecording}
              className="flex-1 rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
            >
              {status?.recording ? t.pause : t.resume}
            </button>
            <select
              aria-label={t.bufferAria}
              value={status?.windowMs ?? 60_000}
              onChange={(e) => void changeWindowMs(Number(e.target.value))}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
            >
              {WINDOW_SECONDS.map((sec) => (
                <option key={sec} value={sec * 1000}>
                  {t.bufferOpt(sec)}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={clearBuffer}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
            >
              {t.clear}
            </button>
          </div>

          {/* Live Metrics */}
          <div className="grid grid-cols-4 gap-2 text-center">
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
              <div className="text-base font-bold font-mono text-white">
                {status?.actionCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-400">{t.actions}</div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
              <div className="text-base font-bold font-mono text-sky-400">
                {status?.networkCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-400">{t.network}</div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
              <div className="text-base font-bold font-mono text-rose-400">
                {status?.errorCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-400">{t.errors}</div>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
              <div className="text-base font-bold font-mono text-slate-300">
                {status?.epochCount ?? 0}
              </div>
              <div className="text-[11px] text-slate-400">{t.checkpoints}</div>
            </div>
          </div>

          {/* Bug Oracle Picker */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">{t.oracleHeading}</span>
              {status?.oracle && (
                <span className="rounded bg-amber-950 px-2 py-0.5 text-[10px] font-mono text-amber-300">
                  {status.oracle.kind}
                </span>
              )}
            </div>
            <button
              type="button"
              disabled={!status.recording}
              onClick={launchPicker}
              className="w-full rounded-lg border border-sky-600/60 bg-sky-950/50 px-3 py-2 text-xs font-semibold text-sky-200 hover:bg-sky-900/50"
            >
              {t.pickBtn}
            </button>
          </div>

          {/* Export & Local Privacy Audit */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-3 space-y-2.5">
            <div className="text-xs font-medium text-slate-300">{t.exportHeading}</div>
            <input
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setPreview(null);
                setToast('');
              }}
              placeholder={t.titlePlaceholder}
              className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
            />
            <input
              type="text"
              value={whitelistText}
              onChange={(e) => {
                setWhitelistText(e.target.value);
                setPreview(null);
                setToast('');
              }}
              placeholder={t.whitelistPlaceholder}
              className="w-full rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder-slate-500"
            />
            {status.screenshotKey && (
              <label className="flex gap-2 text-xs text-amber-200">
                <input
                  type="checkbox"
                  checked={screenshot === status.screenshotKey}
                  onChange={(e) => setScreenshot(e.target.checked ? status.screenshotKey : null)}
                />
                {locale === 'en' ? 'Include the unredacted screenshot' : '附带未经脱敏的截图'}
              </label>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={runPreview}
                className="flex-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {t.previewBtn}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={runExport}
                className="flex-1 rounded-lg bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {t.exportBtn}
              </button>
            </div>

            {preview && (
              <div className="mt-2 rounded-md border border-slate-800 bg-slate-950 p-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                  <span className="text-emerald-400">
                    {t.redactedCount(preview.report.totalReplacements)}
                  </span>
                  {preview.inversionCount > 0 && (
                    <span className="rounded bg-rose-950 px-1.5 py-0.5 text-rose-300">
                      {t.inversionsCount(preview.inversionCount)}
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
              <div className="text-xs font-medium text-slate-300">{t.recentFeed}</div>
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

          {toast && !error && (
            <div className="rounded-md border border-sky-800/60 bg-sky-950/60 px-3 py-1.5 text-xs text-sky-200">
              {toast}
            </div>
          )}
        </fieldset>
      )}
    </div>
  );
}
