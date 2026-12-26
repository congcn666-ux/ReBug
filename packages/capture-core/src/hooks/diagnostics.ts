import type { DiagnosticEvent } from '@rebug/protocol';
import type { LogicalClock } from '../clock.js';

const CONSOLE_PATCHED_FLAG = Symbol.for('rebug.console.patched');

export interface DiagnosticsHookOptions {
  targetWindow?: Window & typeof globalThis;
  targetConsole?: Console;
}

function formatConsoleArgs(args: unknown[]): string {
  return args
    .map((arg) => {
      if (typeof arg === 'string') return arg;
      if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
      try {
        return JSON.stringify(arg);
      } catch {
        return String(arg);
      }
    })
    .join(' ');
}

/**
 * Installs listeners for uncaught JS errors, unhandled promise rejections,
 * and console.error / console.warn diagnostics.
 */
export function installDiagnosticsHook(
  clock: LogicalClock,
  emit: (event: DiagnosticEvent) => void,
  options: DiagnosticsHookOptions = {},
): () => void {
  const win = options.targetWindow ?? (typeof window !== 'undefined' ? window : undefined);
  const cons = options.targetConsole ?? globalThis.console;

  const onError = (event: ErrorEvent) => {
    const stamp = clock.stamp('diag');
    const err = event.error as Error | undefined;
    emit({
      ...stamp,
      kind: 'js-error',
      message: event.message || (err ? `${err.name}: ${err.message}` : 'Unknown JS error'),
      ...(err?.stack ? { stack: err.stack } : {}),
      ...(event.filename ? { sourceUrl: event.filename } : {}),
      ...(typeof event.lineno === 'number' && event.lineno >= 0 ? { lineNumber: event.lineno } : {}),
      ...(typeof event.colno === 'number' && event.colno >= 0 ? { columnNumber: event.colno } : {}),
    });
  };

  const onRejection = (event: PromiseRejectionEvent) => {
    const stamp = clock.stamp('diag');
    const reason = event.reason;
    const message =
      reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason ?? 'Unhandled rejection');
    emit({
      ...stamp,
      kind: 'unhandled-rejection',
      message,
      ...(reason instanceof Error && reason.stack ? { stack: reason.stack } : {}),
    });
  };

  if (win && typeof win.addEventListener === 'function') {
    win.addEventListener('error', onError);
    win.addEventListener('unhandledrejection', onRejection);
  }

  let restoreConsole: (() => void) | undefined;
  if (
    cons &&
    typeof cons.error === 'function' &&
    typeof cons.warn === 'function' &&
    !(cons.error as unknown as Record<symbol, unknown>)[CONSOLE_PATCHED_FLAG]
  ) {
    const origError = cons.error.bind(cons);
    const origWarn = cons.warn.bind(cons);
    const origErrorRef = cons.error;
    const origWarnRef = cons.warn;

    const patchedError = (...args: unknown[]) => {
      const stamp = clock.stamp('diag');
      const errObj = args.find((a): a is Error => a instanceof Error);
      emit({
        ...stamp,
        kind: 'console-error',
        message: formatConsoleArgs(args),
        ...(errObj?.stack ? { stack: errObj.stack } : {}),
      });
      origError(...args);
    };

    const patchedWarn = (...args: unknown[]) => {
      const stamp = clock.stamp('diag');
      emit({
        ...stamp,
        kind: 'console-warn',
        message: formatConsoleArgs(args),
      });
      origWarn(...args);
    };

    (patchedError as unknown as Record<symbol, unknown>)[CONSOLE_PATCHED_FLAG] = true;
    cons.error = patchedError;
    cons.warn = patchedWarn;

    restoreConsole = () => {
      if (cons.error === patchedError) cons.error = origErrorRef;
      if (cons.warn === patchedWarn) cons.warn = origWarnRef;
    };
  }

  let uninstalled = false;
  return () => {
    if (uninstalled) return;
    uninstalled = true;
    if (win && typeof win.removeEventListener === 'function') {
      win.removeEventListener('error', onError);
      win.removeEventListener('unhandledrejection', onRejection);
    }
    restoreConsole?.();
  };
}
