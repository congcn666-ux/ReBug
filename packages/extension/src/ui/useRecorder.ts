import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  RecorderFailure,
  RecorderRequest,
  TabStatusSummary,
  UiToBgRequest,
} from '../shared/messages.js';

async function activeId() {
  const tabs = await browser.tabs.query({ active: true, currentWindow: true });
  return tabs[0]?.id;
}

async function send<T>(request: RecorderRequest): Promise<T> {
  const result = await browser.runtime.sendMessage(request);
  if (!result || result.ok === false) throw new Error(result?.code ?? 'failed');
  return result as T;
}

type Command = Exclude<UiToBgRequest, { type: 'get-status' }>;

export function useRecorder() {
  const [status, setStatus] = useState<TabStatusSummary | null>(null);
  const [error, setError] = useState<RecorderFailure['code'] | null>(null);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  const running = useRef(false);
  const polling = useRef(false);

  const refresh = useCallback(async () => {
    if (running.current || polling.current) return;
    const id = ++generation.current;
    polling.current = true;
    try {
      const tabId = await activeId();
      if (tabId === undefined) throw new Error('unavailable');
      const next = await send<TabStatusSummary>({ type: 'get-status', tabId });
      if (tabId !== (await activeId()) || id !== generation.current) return;
      setStatus(next);
      setError((previous) =>
        previous === 'unavailable' || previous === 'changed' ? null : previous,
      );
    } catch {
      if (id !== generation.current) return;
      setStatus(null);
      setError('unavailable');
    } finally {
      if (id === generation.current) polling.current = false;
    }
  }, []);

  useEffect(() => {
    const invalidate = () => {
      generation.current++;
      running.current = polling.current = false;
    };
    let windowId: number | undefined;
    void browser.windows.getCurrent().then(
      (win) => {
        windowId = win.id;
      },
      () => {},
    );
    const activate = (info: { windowId: number }) => {
      if (windowId !== undefined && info.windowId !== windowId) return;
      invalidate();
      setBusy(false);
      setStatus(null);
      setError(null);
      void refresh();
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 1500);
    const loaded = (_: number, info: { status?: string }) => {
      if (info.status === 'complete') void refresh();
    };
    browser.tabs.onActivated.addListener(activate);
    browser.tabs.onUpdated.addListener(loaded);
    return () => {
      invalidate();
      clearInterval(timer);
      browser.tabs.onActivated.removeListener(activate);
      browser.tabs.onUpdated.removeListener(loaded);
    };
  }, [refresh]);

  async function run<T>(request: Command, done: (value: T) => void) {
    if (!status || running.current) return;
    const id = ++generation.current;
    polling.current = false;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const { tabId, documentKey } = status;
      if (tabId !== (await activeId()) || id !== generation.current) throw new Error('changed');
      const value = await send<T>({ ...request, documentKey });
      const latest = await send<TabStatusSummary>({ type: 'get-status', tabId });
      if (latest.documentKey !== documentKey || tabId !== (await activeId()))
        throw new Error('changed');
      if (id !== generation.current) return;
      setStatus(latest);
      done(value);
    } catch (cause) {
      if (id !== generation.current) return;
      if (
        cause instanceof Error &&
        (cause.message === 'changed' || cause.message === 'unavailable')
      ) {
        setStatus(null);
        setError(cause.message);
      } else {
        setError('failed');
      }
    } finally {
      if (id === generation.current) {
        running.current = false;
        setBusy(false);
      }
    }
  }

  return { status, busy, error, run, refresh };
}
