import { useLayoutEffect, useRef, useState } from 'react';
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
    title: string;
    keys: string;
    keyWarning: string;
    screenshot: string;
    clearPrompt: string;
    cancel: string;
    confirm: string;
    empty: string;
    resumeHint: string;
    working: string;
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
    title: 'Bug title',
    keys: 'Redaction exceptions',
    keyWarning: 'Listed keys may expose original values. Review before sharing.',
    screenshot: 'Include the unredacted screenshot',
    clearPrompt: 'Clear this recording and its screenshot?',
    cancel: 'Cancel',
    confirm: 'Clear recording',
    empty: 'No recorded events yet.',
    resumeHint: 'Resume recording to pick an element.',
    working: 'Working…',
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
    oracleHeading: 'Failure condition',
    pickBtn: 'Pick an element',
    pickToast: 'Click the buggy element on the page',
    exportHeading: 'Local redaction & export',
    titlePlaceholder: 'Optional, e.g. search race',
    whitelistPlaceholder: 'Comma-separated, e.g. sku, orderId',
    previewBtn: 'Preview',
    exportBtn: 'Export .rebug',
    exportToast: (name, kb) => `Exported ${name} (${kb} KB)`,
    redactedCount: (n) => `${n} ${n === 1 ? 'item' : 'items'} redacted locally`,
    inversionsCount: (n) => `${n} race inversion(s) detected`,
    recentFeed: 'Recent events',
    langAria: 'Language',
    langAuto: 'Auto',
  },
  'zh-CN': {
    unavailable: '此页面无法录制。请打开普通网页，安装扩展后请刷新网页。',
    failed: '操作失败，请重试。',
    changed: '页面已切换，请核对当前录制。',
    connecting: '正在连接…',
    retry: '重试',
    title: '问题标题',
    keys: '脱敏例外键名',
    keyWarning: '这些键可能保留原值，分享前请仔细检查。',
    screenshot: '附带未经脱敏的截图',
    clearPrompt: '清空本次录制和截图？',
    cancel: '取消',
    confirm: '确认清空',
    empty: '尚无录制事件。',
    resumeHint: '恢复录制后可点选元素。',
    working: '处理中…',
    recording: '录制中',
    paused: '已暂停',
    pause: '暂停录制',
    resume: '恢复录制',
    bufferAria: '录制窗口时长',
    bufferOpt: (sec) => `缓冲 ${sec} 秒`,
    clear: '清空',
    clearedToast: '缓冲已清空',
    actions: '交互',
    network: '网络',
    errors: '异常',
    checkpoints: '检查点',
    oracleHeading: '异常判定条件',
    pickBtn: '点选异常元素',
    pickToast: '请在页面中点击出现异常的区域',
    exportHeading: '本地脱敏审计与导出',
    titlePlaceholder: '选填，如搜索结果顺序错误',
    whitelistPlaceholder: '选填，逗号分隔，如 sku, orderId',
    previewBtn: '预览脱敏结果',
    exportBtn: '导出 .rebug 包',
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
  const confirmClear = useRef<HTMLDialogElement>(null);
  const resultRegion = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState('');
  const [whitelistText, setWhitelistText] = useState('');
  const [preview, setPreview] = useState<PrivacyPreviewResponse | null>(null);
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [toast, setToast] = useState<string>('');

  useLayoutEffect(() => {
    confirmClear.current?.close();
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

  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    setToast('');
  }, [locale]);

  useLayoutEffect(() => {
    if (toast || preview) resultRegion.current?.scrollIntoView({ block: 'nearest' });
  }, [toast, preview]);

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
        setToast('');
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

  const activity = status
    ? [
        ...status.recentDiagnostics.map((d) => ({ seq: d.seq, name: d.kind, diagnostic: true })),
        ...status.recentActions.map((a) => ({ seq: a.seq, name: a.type, diagnostic: false })),
      ]
        .sort((a, b) => b.seq - a.seq)
        .slice(0, 15)
    : [];

  return (
    <main className={'recorder ' + mode}>
      <header>
        <h1>
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <path d="M3 10a9 9 0 1 1 2 8M3 4v6h6" />
            <circle cx="12" cy="12" r="3" fill="currentColor" />
          </svg>
          ReBug
        </h1>
        {status && (
          <span role="status" className={status.recording ? 'live' : 'paused'}>
            {status.recording ? t.recording : t.paused}
          </span>
        )}
        <select
          aria-label={t.langAria}
          value={langPref}
          onChange={(e) => {
            const next = e.target.value as ExtLanguagePref;
            setLangPref(next);
            saveExtLanguagePref(next);
          }}
        >
          <option value="system">{t.langAuto}</option>
          <option value="en">EN</option>
          <option value="zh-CN">中文</option>
        </select>
      </header>
      {error && (
        <div role="alert">
          {t[error]} {!status && <button onClick={refresh}>{t.retry}</button>}
        </div>
      )}
      {!status && !error && <p role="status">{t.connecting}</p>}
      {status && (
        <fieldset disabled={busy} aria-busy={busy}>
          <section>
            <dl className="metrics">
              {[
                [t.actions, status.actionCount],
                [t.network, status.networkCount],
                [t.errors, status.errorCount],
                [t.checkpoints, status.epochCount],
              ].map(([name, count]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd className={name === t.errors && count ? 'fault' : undefined}>{count}</dd>
                </div>
              ))}
            </dl>
            <div className="controls">
              <button onClick={toggleRecording}>{status.recording ? t.pause : t.resume}</button>
              <select
                aria-label={t.bufferAria}
                value={status.windowMs}
                onChange={(e) => changeWindowMs(Number(e.target.value))}
              >
                {WINDOW_SECONDS.map((sec) => (
                  <option key={sec} value={sec * 1000}>
                    {t.bufferOpt(sec)}
                  </option>
                ))}
              </select>
              <button onClick={() => confirmClear.current?.showModal()}>{t.clear}</button>
            </div>
            <dialog ref={confirmClear} aria-labelledby="clear-question">
              <h2 id="clear-question">{t.clearPrompt}</h2>
              <div className="controls">
                <button onClick={() => confirmClear.current?.close()}>{t.cancel}</button>
                <button
                  className="danger"
                  onClick={() => {
                    confirmClear.current?.close();
                    void clearBuffer();
                  }}
                >
                  {t.confirm}
                </button>
              </div>
            </dialog>
          </section>
          <section>
            <div className="condition">
              <div>
                <h2>{t.oracleHeading}</h2>
                {status.oracle && <code>{status.oracle.kind}</code>}
              </div>
              <button disabled={!status.recording} onClick={launchPicker}>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="7" />
                  <path d="M12 1v6m0 10v6M1 12h6m10 0h6" />
                </svg>
                {t.pickBtn}
              </button>
            </div>
            {!status.recording && <p>{t.resumeHint}</p>}
          </section>
          <section>
            <h2>{t.exportHeading}</h2>
            <label>
              {t.title}
              <input
                type="text"
                value={title}
                placeholder={t.titlePlaceholder}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setPreview(null);
                  setToast('');
                }}
              />
            </label>
            <label>
              {t.keys}
              <input
                type="text"
                value={whitelistText}
                placeholder={t.whitelistPlaceholder}
                aria-describedby={parsePrivacyOptions() ? 'exceptions' : undefined}
                onChange={(e) => {
                  setWhitelistText(e.target.value);
                  setPreview(null);
                  setToast('');
                }}
              />
            </label>
            {parsePrivacyOptions() && (
              <p id="exceptions" className="warning">
                {t.keyWarning}
              </p>
            )}
            {status.screenshotKey && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={screenshot === status.screenshotKey}
                  onChange={(e) => setScreenshot(e.target.checked ? status.screenshotKey : null)}
                />
                {t.screenshot}
              </label>
            )}
            <div className="controls export">
              <button onClick={runPreview}>{t.previewBtn}</button>
              <button className="primary" onClick={runExport}>
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="M12 2v13m-5-5 5 5 5-5M4 15v6h16v-6" />
                </svg>
                {t.exportBtn}
              </button>
            </div>
            <div ref={resultRegion}>
              <div role="status" className="notice">
                {busy ? t.working : !error && !(status.oracle && toast === t.pickToast) && toast}
              </div>
              {preview && (
                <div className="preview">
                  <strong role="status">{t.redactedCount(preview.report.totalReplacements)}</strong>
                  {preview.inversionCount > 0 && (
                    <p className="fault">{t.inversionsCount(preview.inversionCount)}</p>
                  )}
                  {Object.entries(preview.report.hitsByCategory).map(([cat, n]) => (
                    <code key={cat}>
                      {cat} × {n}{' '}
                    </code>
                  ))}
                  {preview.previewDiffs.length > 0 && (
                    <ul tabIndex={0} aria-label={t.previewBtn}>
                      {preview.previewDiffs.slice(0, 12).map((d, i) => (
                        <li key={i}>
                          <code>{d.fieldPath}</code>
                          <div>
                            <span className="fault">{d.beforePreview}</span> →{' '}
                            <span>{d.afterValue}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </section>
          {mode === 'sidepanel' && (
            <section>
              <h2>{t.recentFeed}</h2>
              {activity.length === 0 ? (
                <p>{t.empty}</p>
              ) : (
                <ol className="events">
                  {activity.map((a) => (
                    <li key={a.seq}>
                      <code>#{a.seq}</code>
                      <span className={a.diagnostic ? 'fault' : undefined}>{a.name}</span>
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}
        </fieldset>
      )}
    </main>
  );
}
