import { extractLocatorBundle, type CaptureSession } from '@rebug/capture-core';
import type { PrivacySanitizerOptions } from '@rebug/privacy';
import type { BugOracle, PrivacyReport } from '@rebug/protocol';

export interface FloatingWidgetOptions {
  session: CaptureSession;
  position?: 'bottom-right' | 'bottom-left';
  buttonLabel?: string;
  privacy?: PrivacySanitizerOptions;
  onExport?: (blob: Blob, summary: { filename: string; report: PrivacyReport }) => void | Promise<void>;
  targetDocument?: Document;
  targetWindow?: Window & typeof globalThis;
}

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
  fab.innerHTML = `<span class="rb-dot"></span><span>${options.buttonLabel ?? 'Report Bug'}</span>`;
  shadow.appendChild(fab);

  const hl = doc.createElement('div');
  hl.className = 'rb-hl';
  shadow.appendChild(hl);

  const panel = doc.createElement('div');
  panel.className = 'rb-panel';
  panel.setAttribute('style', side);
  panel.innerHTML = `
    <div style="font-weight:700;font-size:13px;margin-bottom:6px;">ReBug 本地故障反馈</div>
    <input class="rb-input" data-title placeholder="简要描述问题（可选）" />
    <div class="rb-row">
      <button type="button" class="rb-btn" data-pick>点选异常区域</button>
      <button type="button" class="rb-btn rb-btn-primary" data-export>脱敏并导出 .rebug</button>
    </div>
    <div class="rb-meta" data-meta>所有敏感数据将在本地脱敏后再导出。</div>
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
    metaEl.textContent = `已标注异常元素：${locator.testId ?? locator.cssSelector}`;
  };

  fab.addEventListener('click', () => {
    panel.classList.toggle('open');
    const st = options.session.getStats();
    metaEl.textContent = `已缓冲 ${st.actionCount} 步交互 / ${st.networkCount} 条网络请求 / ${st.diagnosticCount} 条诊断`;
  });

  panel.querySelector('[data-pick]')?.addEventListener('click', () => {
    if (picking) return;
    picking = true;
    panel.classList.remove('open');
    doc.addEventListener('mousemove', onPickMove, true);
    doc.addEventListener('click', onPickClick, true);
  });

  panel.querySelector('[data-export]')?.addEventListener('click', async () => {
    metaEl.textContent = '正在本地脱敏并打包...';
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

    metaEl.textContent = `已脱敏 ${result.report.totalReplacements} 处敏感信息并导出 ${filename}`;
  });

  return () => {
    stopPicking();
    host.remove();
  };
}
