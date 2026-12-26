import { extractLocatorBundle } from '@rebug/capture-core';
import type { BugOracle } from '@rebug/protocol';
import { detectSystemLocale, type ExtLocale } from '../shared/i18n.js';

type DomMatcher = Extract<BugOracle, { kind: 'dom-state' }>['matcher'];

export interface ElementPickerOptions {
  targetDocument?: Document;
  targetWindow?: Window & typeof globalThis;
  locale?: ExtLocale;
  onComplete: (oracle: Extract<BugOracle, { kind: 'dom-state' }>) => void;
  onCancel?: () => void;
}

const PICKER_TEXT: Record<
  ExtLocale,
  {
    banner: string;
    escCancel: string;
    modalTitle: string;
    locatorPrefix: string;
    matcherLabel: string;
    optContains: string;
    optEquals: string;
    optExists: string;
    optNotExists: string;
    optAttr: string;
    attrLabel: string;
    attrPlaceholder: string;
    valLabel: string;
    cancel: string;
    confirm: string;
  }
> = {
  en: {
    banner: 'ReBug Element Picker: click the buggy element on the page',
    escCancel: 'ESC Cancel',
    modalTitle: 'Confirm Bug Oracle Condition',
    locatorPrefix: 'Locator: ',
    matcherLabel: 'Matcher',
    optContains: 'Contains buggy text (contains-text)',
    optEquals: 'Equals buggy text (equals-text)',
    optExists: 'Buggy element exists (exists)',
    optNotExists: 'Expected element missing (not-exists)',
    optAttr: 'Attribute equals buggy value (attribute-equals)',
    attrLabel: 'Attribute Name (attributeName)',
    attrPlaceholder: 'e.g. class / aria-invalid / data-state',
    valLabel: 'Observed buggy value',
    cancel: 'Cancel',
    confirm: 'Confirm Oracle',
  },
  'zh-CN': {
    banner: 'ReBug 异常标注：点击页面中显示错误的元素',
    escCancel: 'ESC 取消',
    modalTitle: '确认 Bug 异常状态特征 (Oracle)',
    locatorPrefix: '定位器：',
    matcherLabel: '匹配规则',
    optContains: '包含错误文本 (contains-text)',
    optEquals: '等于错误文本 (equals-text)',
    optExists: '错误元素存在 (exists)',
    optNotExists: '预期元素缺失 (not-exists)',
    optAttr: '属性等于错误值 (attribute-equals)',
    attrLabel: '属性名 (attributeName)',
    attrPlaceholder: '例如 class / aria-invalid / data-state',
    valLabel: '当前触发 Bug 时的异常特征值',
    cancel: '取消',
    confirm: '确认标注异常',
  },
};

const PICKER_STYLES = `
  :host { all: initial; }
  .rb-banner {
    position: fixed; top: 12px; left: 50%; transform: translateX(-50%);
    z-index: 2147483647; background: #0f172a; color: #f8fafc;
    border: 1px solid #38bdf8; border-radius: 10px; padding: 8px 16px;
    font: 600 13px/1.4 system-ui, -apple-system, sans-serif;
    box-shadow: 0 12px 30px rgba(0,0,0,0.45); display: flex; align-items: center; gap: 12px;
  }
  .rb-banner button {
    background: #1e293b; color: #cbd5e1; border: 1px solid #334155;
    border-radius: 6px; padding: 3px 10px; cursor: pointer; font-size: 12px;
  }
  .rb-highlight {
    position: fixed; pointer-events: none; z-index: 2147483646;
    border: 2px solid #38bdf8; background: rgba(56, 189, 248, 0.14);
    border-radius: 4px; transition: all 60ms ease-out; display: none;
  }
  .rb-tag {
    position: fixed; pointer-events: none; z-index: 2147483647;
    background: #0284c7; color: #fff; padding: 2px 7px; border-radius: 4px;
    font: 500 11px/1.3 ui-monospace, SFMono-Regular, monospace; display: none;
  }
  .rb-modal-backdrop {
    position: fixed; inset: 0; z-index: 2147483647;
    background: rgba(2, 6, 23, 0.55); display: flex; align-items: center; justify-content: center;
    font-family: system-ui, -apple-system, sans-serif;
  }
  .rb-modal {
    width: 390px; max-width: calc(100vw - 24px); background: #0f172a; color: #f1f5f9;
    border: 1px solid #334155; border-radius: 12px; padding: 18px;
    box-shadow: 0 24px 60px rgba(0,0,0,0.6);
  }
  .rb-modal h3 { margin: 0 0 6px; font-size: 15px; font-weight: 700; color: #fff; }
  .rb-sub { margin: 0 0 12px; font-size: 12px; color: #94a3b8; word-break: break-all; }
  .rb-field { margin-bottom: 10px; }
  .rb-field label { display: block; font-size: 12px; color: #cbd5e1; margin-bottom: 4px; }
  .rb-field select, .rb-field input {
    width: 100%; box-sizing: border-box; background: #020617; color: #f8fafc;
    border: 1px solid #334155; border-radius: 7px; padding: 7px 10px; font-size: 13px;
  }
  .rb-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
  .rb-btn-cancel {
    background: #1e293b; color: #e2e8f0; border: 1px solid #334155;
    border-radius: 7px; padding: 7px 12px; font-size: 12px; cursor: pointer;
  }
  .rb-btn-ok {
    background: #0284c7; color: #fff; border: none;
    border-radius: 7px; padding: 7px 14px; font-size: 12px; font-weight: 600; cursor: pointer;
  }
`;

/**
 * Launches a Shadow-DOM isolated Element Picker on the current page so users can
 * visually select a buggy DOM region (for non-throwing logic/race bugs) and build a `dom-state` Oracle.
 */
export function startElementPicker(options: ElementPickerOptions): () => void {
  const doc = options.targetDocument ?? document;
  const win = options.targetWindow ?? window;
  const t = PICKER_TEXT[options.locale ?? detectSystemLocale(win)];

  doc.querySelector('[data-rebug-ui="picker"]')?.remove();

  const host = doc.createElement('div');
  host.setAttribute('data-rebug-ui', 'picker');
  const shadow = host.attachShadow({ mode: 'open' });

  const styleEl = doc.createElement('style');
  styleEl.textContent = PICKER_STYLES;
  shadow.appendChild(styleEl);

  const banner = doc.createElement('div');
  banner.className = 'rb-banner';
  banner.innerHTML = `<span>${t.banner}</span><button type="button" data-cancel>${t.escCancel}</button>`;
  shadow.appendChild(banner);

  const highlight = doc.createElement('div');
  highlight.className = 'rb-highlight';
  shadow.appendChild(highlight);

  const tagBadge = doc.createElement('div');
  tagBadge.className = 'rb-tag';
  shadow.appendChild(tagBadge);

  doc.documentElement.appendChild(host);

  let active = true;
  let pickingLocked = false;
  let hoveredEl: Element | null = null;

  const cleanup = () => {
    if (!active) return;
    active = false;
    doc.removeEventListener('mousemove', onMouseMove, true);
    doc.removeEventListener('click', onClick, true);
    win.removeEventListener('keydown', onKeyDown, true);
    host.remove();
  };

  const cancel = () => {
    cleanup();
    options.onCancel?.();
  };

  banner.querySelector('[data-cancel]')?.addEventListener('click', (e) => {
    e.stopPropagation();
    cancel();
  });

  const updateHighlight = (el: Element) => {
    if (typeof el.getBoundingClientRect !== 'function') return;
    const rect = el.getBoundingClientRect();
    highlight.style.display = 'block';
    highlight.style.left = `${rect.left}px`;
    highlight.style.top = `${rect.top}px`;
    highlight.style.width = `${rect.width}px`;
    highlight.style.height = `${rect.height}px`;

    const testId = el.getAttribute('data-testid');
    const label = testId
      ? `${el.tagName.toLowerCase()}[data-testid="${testId}"]`
      : el.id
        ? `${el.tagName.toLowerCase()}#${el.id}`
        : el.tagName.toLowerCase();

    tagBadge.textContent = label;
    tagBadge.style.display = 'block';
    tagBadge.style.left = `${Math.max(4, rect.left)}px`;
    tagBadge.style.top = `${Math.max(4, rect.top - 22)}px`;
  };

  const openConfirmModal = (el: Element) => {
    pickingLocked = true;
    const locator = extractLocatorBundle(el);
    const sampleText = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);

    const backdrop = doc.createElement('div');
    backdrop.className = 'rb-modal-backdrop';
    backdrop.innerHTML = `
      <div class="rb-modal">
        <h3>${t.modalTitle}</h3>
        <p class="rb-sub">${t.locatorPrefix}${locator.testId ? `data-testid="${locator.testId}"` : locator.cssSelector}</p>
        <div class="rb-field">
          <label>${t.matcherLabel}</label>
          <select data-matcher>
            <option value="contains-text" selected>${t.optContains}</option>
            <option value="equals-text">${t.optEquals}</option>
            <option value="exists">${t.optExists}</option>
            <option value="not-exists">${t.optNotExists}</option>
            <option value="attribute-equals">${t.optAttr}</option>
          </select>
        </div>
        <div class="rb-field" data-attr-wrap style="display:none;">
          <label>${t.attrLabel}</label>
          <input data-attr type="text" placeholder="${t.attrPlaceholder}" />
        </div>
        <div class="rb-field">
          <label>${t.valLabel}</label>
          <input data-val type="text" />
        </div>
        <div class="rb-actions">
          <button type="button" class="rb-btn-cancel" data-modal-cancel>${t.cancel}</button>
          <button type="button" class="rb-btn-ok" data-modal-ok>${t.confirm}</button>
        </div>
      </div>
    `;

    const matcherSel = backdrop.querySelector('[data-matcher]') as HTMLSelectElement;
    const attrWrap = backdrop.querySelector('[data-attr-wrap]') as HTMLElement;
    const attrInput = backdrop.querySelector('[data-attr]') as HTMLInputElement;
    const valInput = backdrop.querySelector('[data-val]') as HTMLInputElement;
    valInput.value = sampleText;

    matcherSel.addEventListener('change', () => {
      attrWrap.style.display = matcherSel.value === 'attribute-equals' ? 'block' : 'none';
    });

    backdrop.querySelector('[data-modal-cancel]')?.addEventListener('click', () => cancel());
    backdrop.querySelector('[data-modal-ok]')?.addEventListener('click', () => {
      const matcher = matcherSel.value as DomMatcher;
      const oracle: Extract<BugOracle, { kind: 'dom-state' }> = {
        kind: 'dom-state',
        locator,
        matcher,
        expectedBadValue: valInput.value.trim(),
        ...(matcher === 'attribute-equals' && attrInput.value.trim()
          ? { attributeName: attrInput.value.trim() }
          : {}),
      };
      cleanup();
      options.onComplete(oracle);
    });

    shadow.appendChild(backdrop);
  };

  const onMouseMove = (evt: MouseEvent) => {
    if (pickingLocked) return;
    const target = evt.target as Element | null;
    if (!target || target === host || host.contains(target)) return;
    hoveredEl = target;
    updateHighlight(target);
  };

  const onClick = (evt: MouseEvent) => {
    if (pickingLocked) return;
    const target = evt.target as Element | null;
    if (!target || target === host || host.contains(target)) return;
    evt.preventDefault();
    evt.stopPropagation();
    evt.stopImmediatePropagation();
    openConfirmModal(hoveredEl ?? target);
  };

  const onKeyDown = (evt: KeyboardEvent) => {
    if (evt.key === 'Escape') {
      evt.preventDefault();
      cancel();
    }
  };

  doc.addEventListener('mousemove', onMouseMove, true);
  doc.addEventListener('click', onClick, true);
  win.addEventListener('keydown', onKeyDown, true);

  return cleanup;
}
