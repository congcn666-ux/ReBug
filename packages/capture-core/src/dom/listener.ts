import type { ActionEvent, CookieRecord, EnvironmentSnapshot, ModifierKey } from '@rebug/protocol';
import type { LogicalClock } from '../clock.js';
import { extractLocatorBundle } from '../locator/index.js';

const SENSITIVE_AUTOCOMPLETE_RE = /^(?:current-password|new-password|one-time-code|cc-)/i;
const CAPTURED_SPECIAL_KEYS = new Set([
  'Enter',
  'Escape',
  'Tab',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

export interface DomListenerOptions {
  targetWindow?: Window & typeof globalThis;
  targetDocument?: Document;
  scrollThrottleMs?: number;
  ignoreSelector?: string;
}

/**
 * L1 source-level privacy check: returns true if the element's value MUST NEVER be captured in plaintext.
 */
export function isMaskedElement(el: Element | null): boolean {
  if (!el) return false;
  if (el.tagName.toLowerCase() === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'password') return true;
  }
  const autocomplete = el.getAttribute('autocomplete')?.trim();
  if (autocomplete && SENSITIVE_AUTOCOMPLETE_RE.test(autocomplete)) {
    return true;
  }
  if (typeof el.closest === 'function' && el.closest('.rebug-mask, [data-rebug-mask]')) {
    return true;
  }
  return false;
}

function maskAtSource(length: number): string {
  const safeLen = Math.max(1, Math.min(length, 16));
  return '•'.repeat(safeLen);
}

function readStorageSafely(storage: Storage | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!storage) return out;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key !== null) {
        const val = storage.getItem(key);
        if (val !== null) out[key] = val;
      }
    }
  } catch {
    // Ignore SecurityError in sandboxed iframes/opaque origins
  }
  return out;
}

function parseDocumentCookies(cookieStr: string, hostname: string): CookieRecord[] {
  if (!cookieStr) return [];
  const records: CookieRecord[] = [];
  for (const part of cookieStr.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (!name) continue;
    records.push({
      name,
      value,
      domain: hostname || 'localhost',
      path: '/',
    });
  }
  return records;
}

/**
 * Captures a lightweight EnvironmentSnapshot checkpoint from the current window/document.
 */
export function captureEnvironmentSnapshot(
  clock: LogicalClock,
  win: Window & typeof globalThis,
  doc: Document,
  extraCookies: CookieRecord[] = [],
): EnvironmentSnapshot {
  const url = win.location?.href || 'about:blank';
  let hostname = 'localhost';
  try {
    hostname = new URL(url).hostname || 'localhost';
  } catch {
    // keep localhost fallback
  }

  let timezone = 'UTC';
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    // fallback UTC
  }

  const docCookies = parseDocumentCookies(doc.cookie || '', hostname);
  const mergedCookieMap = new Map<string, CookieRecord>();
  for (const ck of docCookies) {
    mergedCookieMap.set(`${ck.domain}|${ck.path}|${ck.name}`, ck);
  }
  for (const ck of extraCookies) {
    mergedCookieMap.set(`${ck.domain}|${ck.path}|${ck.name}`, ck);
  }

  return {
    id: clock.nextId('chk'),
    baseSeq: clock.currentSeq(),
    url,
    viewport: {
      width: Math.max(1, Math.round(win.innerWidth || 1280)),
      height: Math.max(1, Math.round(win.innerHeight || 720)),
    },
    userAgent: win.navigator?.userAgent || 'Unknown',
    locale: win.navigator?.language || 'en-US',
    timezone,
    localStorage: readStorageSafely(win.localStorage),
    sessionStorage: readStorageSafely(win.sessionStorage),
    cookies: Array.from(mergedCookieMap.values()),
    initialClock: clock.wallTime(),
  };
}

function collectModifiers(evt: MouseEvent | KeyboardEvent): ModifierKey[] | undefined {
  const mods: ModifierKey[] = [];
  if (evt.ctrlKey) mods.push('Control');
  if (evt.shiftKey) mods.push('Shift');
  if (evt.altKey) mods.push('Alt');
  if (evt.metaKey) mods.push('Meta');
  return mods.length > 0 ? mods : undefined;
}

/**
 * Installs capture-phase DOM interaction listeners with L1 source-level password/mask protection.
 */
export function installDomListener(
  clock: LogicalClock,
  emit: (action: ActionEvent) => void,
  options: DomListenerOptions = {},
): () => void {
  const win = options.targetWindow ?? (typeof window !== 'undefined' ? window : undefined);
  const doc = options.targetDocument ?? (typeof document !== 'undefined' ? document : undefined);
  if (!win || !doc) return () => {};

  const scrollThrottleMs = options.scrollThrottleMs ?? 200;
  const ignoreSelector = options.ignoreSelector ?? '[data-rebug-ui]';

  const shouldIgnore = (target: EventTarget | null): target is Element => {
    if (!target || typeof (target as Element).tagName !== 'string') return true;
    const el = target as Element;
    if (ignoreSelector && typeof el.closest === 'function' && el.closest(ignoreSelector)) {
      return true;
    }
    return false;
  };

  const currentUrl = () => win.location?.href || 'about:blank';

  const onClick = (evt: Event) => {
    if (shouldIgnore(evt.target)) return;
    const el = evt.target as Element;
    const stamp = clock.stamp('act');
    const modifiers = collectModifiers(evt as MouseEvent);
    emit({
      ...stamp,
      type: evt.type === 'dblclick' ? 'dblclick' : 'click',
      url: currentUrl(),
      locator: extractLocatorBundle(el),
      ...(modifiers ? { modifiers } : {}),
    });
  };

  const onInputOrChange = (evt: Event) => {
    if (shouldIgnore(evt.target)) return;
    const el = evt.target as Element;
    const tag = el.tagName.toLowerCase();
    const masked = isMaskedElement(el);

    let value: string | undefined;
    let actionType: ActionEvent['type'] = evt.type === 'change' ? 'change' : 'input';

    if (tag === 'select') {
      actionType = 'select';
      value = masked ? maskAtSource(4) : (el as HTMLSelectElement).value;
    } else if (tag === 'input') {
      const inputEl = el as HTMLInputElement;
      const inputType = (inputEl.type || 'text').toLowerCase();
      if (inputType === 'checkbox' || inputType === 'radio') {
        if (evt.type !== 'change') return;
        value = String(inputEl.checked);
      } else if (inputType === 'file') {
        if (evt.type !== 'change') return;
        const files = inputEl.files ? Array.from(inputEl.files).map((f) => f.name) : [];
        value = JSON.stringify(files);
      } else {
        value = masked ? maskAtSource(inputEl.value.length) : inputEl.value;
      }
    } else if (tag === 'textarea') {
      const ta = el as HTMLTextAreaElement;
      value = masked ? maskAtSource(ta.value.length) : ta.value;
    } else if (el.getAttribute('contenteditable') === 'true') {
      const text = el.textContent ?? '';
      value = masked ? maskAtSource(text.length) : text;
    } else {
      return;
    }

    const stamp = clock.stamp('act');
    emit({
      ...stamp,
      type: actionType,
      url: currentUrl(),
      locator: extractLocatorBundle(el),
      value,
    });
  };

  const onKeyDown = (evt: Event) => {
    const kb = evt as KeyboardEvent;
    const isShortcut = kb.ctrlKey || kb.metaKey || kb.altKey;
    if (!CAPTURED_SPECIAL_KEYS.has(kb.key) && !isShortcut) return;
    if (shouldIgnore(evt.target)) return;
    const el = evt.target as Element;
    // Never leak individual shortcut keys typed inside masked password inputs unless Enter/Tab/Escape
    if (isMaskedElement(el) && !CAPTURED_SPECIAL_KEYS.has(kb.key)) return;

    const stamp = clock.stamp('act');
    const modifiers = collectModifiers(kb);
    emit({
      ...stamp,
      type: 'keydown',
      url: currentUrl(),
      locator: extractLocatorBundle(el),
      value: kb.key,
      ...(modifiers ? { modifiers } : {}),
    });
  };

  const onSubmit = (evt: Event) => {
    if (shouldIgnore(evt.target)) return;
    const el = evt.target as Element;
    const stamp = clock.stamp('act');
    emit({
      ...stamp,
      type: 'submit',
      url: currentUrl(),
      locator: extractLocatorBundle(el),
    });
  };

  let lastScrollPerf = -Infinity;
  const onScroll = () => {
    const now = clock.perfNow();
    if (now - lastScrollPerf < scrollThrottleMs) return;
    lastScrollPerf = now;
    const stamp = clock.stamp('act');
    emit({
      ...stamp,
      type: 'scroll',
      url: currentUrl(),
      scrollPos: {
        x: Math.round(win.scrollX || 0),
        y: Math.round(win.scrollY || 0),
      },
    });
  };

  doc.addEventListener('click', onClick, true);
  doc.addEventListener('dblclick', onClick, true);
  doc.addEventListener('input', onInputOrChange, true);
  doc.addEventListener('change', onInputOrChange, true);
  doc.addEventListener('keydown', onKeyDown, true);
  doc.addEventListener('submit', onSubmit, true);
  win.addEventListener('scroll', onScroll, { capture: true, passive: true });

  return () => {
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('dblclick', onClick, true);
    doc.removeEventListener('input', onInputOrChange, true);
    doc.removeEventListener('change', onInputOrChange, true);
    doc.removeEventListener('keydown', onKeyDown, true);
    doc.removeEventListener('submit', onSubmit, true);
    win.removeEventListener('scroll', onScroll, true);
  };
}
