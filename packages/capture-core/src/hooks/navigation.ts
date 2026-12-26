import type { ActionEvent } from '@rebug/protocol';
import type { LogicalClock } from '../clock.js';

const HISTORY_PATCHED_FLAG = Symbol.for('rebug.history.patched');

export interface NavigationHookOptions {
  targetWindow?: Window & typeof globalThis;
}

/**
 * Tracks SPA history.pushState / replaceState, popstate, and hashchange navigations.
 */
export function installNavigationHook(
  clock: LogicalClock,
  emit: (event: ActionEvent) => void,
  options: NavigationHookOptions = {},
): () => void {
  const win = options.targetWindow ?? (typeof window !== 'undefined' ? window : undefined);
  if (!win) return () => {};

  let lastUrl = win.location?.href ?? '';

  const emitIfChanged = () => {
    const nextUrl = win.location?.href ?? '';
    if (!nextUrl || nextUrl === lastUrl) return;
    lastUrl = nextUrl;
    const stamp = clock.stamp('act');
    emit({
      ...stamp,
      type: 'navigate',
      url: nextUrl,
    });
  };

  const onPopState = () => emitIfChanged();
  const onHashChange = () => emitIfChanged();

  win.addEventListener('popstate', onPopState);
  win.addEventListener('hashchange', onHashChange);

  let restoreHistory: (() => void) | undefined;
  const hist = win.history;
  if (
    hist &&
    typeof hist.pushState === 'function' &&
    typeof hist.replaceState === 'function' &&
    !(hist.pushState as unknown as Record<symbol, unknown>)[HISTORY_PATCHED_FLAG]
  ) {
    const origPush = hist.pushState;
    const origReplace = hist.replaceState;

    const patchedPush: History['pushState'] = function rebugPushState(data, unused, url) {
      const result = origPush.call(hist, data, unused, url);
      emitIfChanged();
      return result;
    };

    const patchedReplace: History['replaceState'] = function rebugReplaceState(data, unused, url) {
      const result = origReplace.call(hist, data, unused, url);
      emitIfChanged();
      return result;
    };

    (patchedPush as unknown as Record<symbol, unknown>)[HISTORY_PATCHED_FLAG] = true;
    hist.pushState = patchedPush;
    hist.replaceState = patchedReplace;

    restoreHistory = () => {
      if (hist.pushState === patchedPush) hist.pushState = origPush;
      if (hist.replaceState === patchedReplace) hist.replaceState = origReplace;
    };
  }

  let uninstalled = false;
  return () => {
    if (uninstalled) return;
    uninstalled = true;
    win.removeEventListener('popstate', onPopState);
    win.removeEventListener('hashchange', onHashChange);
    restoreHistory?.();
  };
}
