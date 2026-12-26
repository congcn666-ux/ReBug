import { extractLocatorBundle, type CaptureSession } from '@rebug/capture-core';
import type { PrivacySanitizerOptions } from '@rebug/privacy';
import type { BugOracle, PrivacyReport } from '@rebug/protocol';

export type SdkLocale = 'auto' | 'en' | 'zh-CN';

export interface FloatingWidgetOptions {
  session: CaptureSession;
  position?: 'bottom-right' | 'bottom-left';
  buttonLabel?: string;
  locale?: SdkLocale;
  privacy?: PrivacySanitizerOptions;
  onExport?: (blob: Blob, summary: { filename: string; report: PrivacyReport }) => void | Promise<void>;
  targetDocument?: Document;
  targetWindow?: Window & typeof globalThis;
}

function resolveSdkLocale(pref: SdkLocale | undefined, win: Window & typeof globalThis): 'en' | 'zh-CN' {
  if (pref === 'en' || pref === 'zh-CN') return pref;
  const langs = win.navigator?.languages?.length ? win.navigator.languages : [win.navigator?.language];
  for (const lang of langs) {
    if (!lang) continue;
    const lower = lang.toLowerCase();
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower.startsWith('en')) return 'en';
  }
  return 'en';
}

const SDK_TEXT = {
  en: {
    fab: 'Report Bug',
    title: 'ReBug Local Bug Report',
    placeholder: 'Brief description (optional)',
    pick: 'Pick Buggy Area',
    exportBtn: 'Redact & Export .rebug',
    hint: 'Sensitive data is redacted locally before export.',
    picked: (sel: string) => `Marked element: ${sel}`,
    stats: (a: number, n: number, d: number) => `Buffered ${a} actions / ${n} requests / ${d} diagnostics`,
    exporting: 'Redacting and packing locally…',
    exported: (c: number, f: string) => `Redacted ${c} item(s) and exported ${f}`,
  },
  'zh-CN': {
    fab: '上报缺陷',
    title: 'ReBug 本地故障反馈',
    placeholder: '简要描述问题（可选）',
    pick: '点选异常区域',
    exportBtn: '脱敏并导出 .rebug',
    hint: '所有敏感数据将在本地脱敏后再导出。',
    picked: (sel: string) => `已标注异常元素：${sel}`,
    stats: (a: number, n: number, d: number) => `已缓冲 ${a} 步交互 / ${n} 条网络请求 / ${d} 条诊断`,
    exporting: '正在本地脱敏并打包...',
    exported: (c: number, f: string) => `已脱敏 ${c} 处敏感信息并导出 ${f}`,
  },
} as const;

const WIDGET_CSS = `
  :host { all: initial; }
  .rb-fab {
    position: fixed; bottom: 18px; z-index: 2147483645;
    background: #0f172a; color: #f8fafc; border: 1px solid #38bdf8;
    border-radius: 999px; padding: 8px 14px; font: 600 12px/1.2 system-ui, sans-serif;
    cursor: pointer; box-shadow: 0 8px 24px rgba(0,0,0,0.35);
    display: inline-flex; align-items: center; gap: 6px;
  }
  .rb-dot { width: 7px; height: 7px; border-radius: 50%; background: #34d399; }
  .rb-panel {
    position: fixed; bottom: 60px; z-index: 2147483646; width: 320px;
    background: #0f172a; color: #f1f5f9; border: 1px solid #334155;
    border-radius: 12px; padding: 14px; font: 12px/1.5 system-ui, sans-serif;
    box-shadow: 0 18px 42px rgba(0,0,0,0.5); display: none;
  }
  .rb-panel.open { display: block; }
  .rb-row { display: flex; gap: 8px; margin-top: 8px; }
  .rb-input {
    width: 100%; box-sizing: border-box; background: #020617; color: #fff;
    border: 1px solid #334155; border-radius: 6px; padding: 6px 8px; font-size: 12px;
  }
  .rb-btn {
    flex: 1; background: #1e293b; color: #e2e8f0; border: 1px solid #334155;
    border-radius: 6px; padding: 6px 8px; font-size: 12px; cursor: pointer;
  }
  .rb-btn-primary { background: #0284c7; border-color: #0284c7; color: #fff; font-weight: 600; }
  .rb-meta { margin-top: 8px; color: #94a3b8; font-size: 11px; }
  .rb-hl {
    position: fixed; pointer-events: none; z-index: 2147483647;
    border: 2px solid #38bdf8; background: rgba(56,189,248,0.16); display: none;
  }
`;

export function mountFloatingWidget(options: FloatingWidgetOptions): () => void {
  const doc = options.targetDocument ?? document;
  const win = options.targetWindow ?? window;
  const t = SDK_TEXT[resolveSdkLocale(options.locale, win)];
  const side = options.position === 'bottom-left' ? 'left: 18px;' : 'right: 18px;';

  const host = doc.createElement('div');
  host.setAttribute('data-rebug-ui', 'sdk-widget');
  const shadow = host.attachShadow({ mode: 'open' });

  const style = doc.createElement('style');
  style.textContent = WIDGET_CSS;
  shadow.appendChild(style);

  const fab = doc.createElement('button');
  fab.type = 'button';
  fab.className = 'rb-fab';
  fab.setAttribute('style', side);
  fab.innerHTML = `<span class="rb-dot"></span><span>${options.buttonLabel ?? t.fab}</span>`;
  shadow.appendChild(fab);

  const hl = doc.createElement('div');
  hl.className = 'rb-hl';
  shadow.appendChild(hl);

  const panel = doc.createElement('div');
  panel.className = 'rb-panel';
  panel.setAttribute('style', side);
  panel.innerHTML = `
    <div style="font-weight:700;font-size:13px;margin-bottom:6px;">${t.title}</div>
    <input class="rb-input" data-title placeholder="${t.placeholder}" />
    <div class="rb-row">
      <button type="button" class="rb-btn" data-pick>${t.pick}</button>
      <button type="button" class="rb-btn rb-btn-primary" data-export>${t.exportBtn}</button>
    </div>
    <div class="rb-meta" data-meta>${t.hint}</div>
  `;
  shadow.appendChild(panel);
  doc.documentElement.appendChild(host);

  const titleInput = panel.querySelector('[data-title]') as HTMLInputElement;
  const metaEl = panel.querySelector('[data-meta]') as HTMLElement;
  let picking = false;

  const stopPicking = () => {
    picking = false;
    hl.style.display = 'none';
    doc.removeEventListener('mousemove', onPickMove, true);
    doc.removeEventListener('click', onPickClick, true);
  };

  const onPickMove = (evt: MouseEvent) => {
    const el = evt.target as Element | null;
    if (!el || host.contains(el) || el === host || typeof el.getBoundingClientRect !== 'function') return;
    const r = el.getBoundingClientRect();
    hl.style.display = 'block';
    hl.style.left = `${r.left}px`;
    hl.style.top = `${r.top}px`;
    hl.style.width = `${r.width}px`;
    hl.style.height = `${r.height}px`;
  };

  const onPickClick = (evt: MouseEvent) => {
    const el = evt.target as Element | null;
    if (!el || host.contains(el) || el === host) return;
    evt.preventDefault();
    evt.stopPropagation();
    const locator = extractLocatorBundle(el);
    const badText = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const oracle: BugOracle = {
      kind: 'dom-state',
      locator,
      matcher: 'contains-text',
      expectedBadValue: badText,
    };
    options.session.setOracle(oracle);
    stopPicking();
    panel.classList.add('open');
    metaEl.textContent = t.picked(locator.testId ?? locator.cssSelector);
  };

  fab.addEventListener('click', () => {
    panel.classList.toggle('open');
    const st = options.session.getStats();
    metaEl.textContent = t.stats(st.actionCount, st.networkCount, st.diagnosticCount);
  });

  panel.querySelector('[data-pick]')?.addEventListener('click', () => {
    if (picking) return;
    picking = true;
    panel.classList.remove('open');
    doc.addEventListener('mousemove', onPickMove, true);
    doc.addEventListener('click', onPickClick, true);
  });

  panel.querySelector('[data-export]')?.addEventListener('click', async () => {
    metaEl.textContent = t.exporting;
    const title = titleInput.value.trim() || undefined;
    const result = await options.session.exportArchive({
      title,
      privacy: options.privacy,
    });
    const filename = `${(title || result.bundle.manifest.bundleId).replace(/[^a-z0-9-_]+/gi, '-').toLowerCase()}.rebug`;
    const blob = new Blob([new Uint8Array(result.bytes)], { type: 'application/zip' });

    if (options.onExport) {
      await options.onExport(blob, { filename, report: result.report });
    } else if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const url = URL.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      win.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    metaEl.textContent = t.exported(result.report.totalReplacements, filename);
  });

  return () => {
    stopPicking();
    host.remove();
  };
}
