import { hc } from 'hono/client';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { AppType, EngineEvent, RunInput, RunKind } from '@rebug/server';
import type { RebugBundle, WorkspaceBundleEntry } from '@rebug/protocol';
import { useEffect, useRef, useState } from 'react';
import { getMessages } from './i18n';

export type Detail = Omit<RebugBundle, 'screenshots'> & { screenshots: Record<string, string> };
type Session = { token: string; initialBundleId?: string };
type Connection = Session & { port: number; browserAvailable?: boolean };

async function checked<T>(response: {
  ok: boolean;
  status: number;
  json(): Promise<T>;
}): Promise<T> {
  if (!response.ok) {
    const msg = getMessages().connection;
    if (response.status === 401 || response.status === 403) throw new Error(msg.authExpired);
    if (response.status === 400) throw new Error(msg.badRequest);
    if (response.status === 404) throw new Error(msg.notFound);
    throw new Error(msg.httpError(response.status));
  }
  return response.json();
}

async function session(): Promise<Connection> {
  if (isTauri()) {
    const connection = await invoke<Connection>('get_engine_connection');
    if (connection.browserAvailable === false) {
      throw new Error(getMessages().connection.noBrowser);
    }
    return connection;
  }
  const launch = new URLSearchParams(location.hash.slice(1)).get('launch');
  const key = 'rebug-session';
  let info: Session;
  if (launch) {
    history.replaceState(null, '', location.pathname);
    info = await checked<Session>(await fetch('/studio/session', { method: 'POST', body: launch }));
    sessionStorage.setItem(key, JSON.stringify(info));
  } else {
    const cached = sessionStorage.getItem(key);
    if (!cached) throw new Error(getMessages().connection.needLaunchLink);
    info = JSON.parse(cached);
  }
  return { ...info, port: Number(location.port) };
}

export async function connect() {
  const { port, token, initialBundleId } = await session();
  const url = 'http://127.0.0.1:' + port;
  const headers = { Authorization: 'Bearer ' + token };
  const api = hc<AppType>(url, { headers }).api;
  return {
    initialBundleId,
    port,
    async list(): Promise<WorkspaceBundleEntry[]> {
      return checked(await api.bundles.list.$post());
    },
    async detail(id: string): Promise<Detail> {
      return checked(await api.bundles[':id'].detail.$post({ param: { id } }));
    },
    async importFile(file: File) {
      if (!/\.rebug$/i.test(file.name)) throw new Error(getMessages().connection.invalidFileExt);
      if (file.size > 64 * 1024 * 1024) throw new Error(getMessages().imports.tooLarge);
      return checked<WorkspaceBundleEntry>(
        await fetch(url + '/api/bundles', { method: 'POST', headers, body: file }),
      );
    },
    async remove(id: string) {
      return checked(await api.bundles[':id'].$delete({ param: { id } }));
    },
    async minimized(id: string) {
      return checked(await api.bundles[':id'].minimized.$post({ param: { id } }));
    },
    async promote(id: string) {
      return checked(await api.bundles[':id'].promote.$post({ param: { id } }));
    },
    async start(kind: RunKind, input: RunInput) {
      return checked(await api.runs[kind].$post({ json: input }));
    },
    async cancel(id: string) {
      return checked(await api.runs[':id'].cancel.$post({ param: { id } }));
    },
    async screenshot(id: string) {
      return checked(
        await api.runs[':id'].screenshot[':kind'].$post({ param: { id, kind: 'final' } }),
      );
    },
    async generate(input: RunInput) {
      return checked(await api.codegen.$post({ json: input }));
    },
    async summary(id: string) {
      return checked(await api.runs[':id'].summary.$post({ param: { id } }));
    },
    socket(id: string, after: number) {
      return new WebSocket(
        'ws://127.0.0.1:' +
          port +
          '/ws/runs/' +
          encodeURIComponent(id) +
          '?token=' +
          encodeURIComponent(token) +
          '&after=' +
          after,
      );
    },
  };
}
export type Client = Awaited<ReturnType<typeof connect>>;

type StreamStatus = 'connected' | 'reconnecting' | 'disconnected';

export function useRunEvents(
  client: Client,
  id: string | undefined,
  receive: (event: EngineEvent) => void,
) {
  const callback = useRef(receive);
  useEffect(() => {
    callback.current = receive;
  });
  const [status, setStatus] = useState<StreamStatus>('connected');
  const [incomplete, setIncomplete] = useState(false);
  const retry = useRef<() => void>(() => {});

  useEffect(() => {
    setStatus('connected');
    if (!id) return;
    const runId = id;
    setIncomplete(false);
    let cursor = 0;
    let attempts = 0;
    let stopped = false;
    let socket: WebSocket | undefined;
    let timer: number | undefined;

    function finish(event: EngineEvent) {
      stopped = true;
      socket?.close();
      setStatus('connected');
      callback.current(event);
    }

    async function recover() {
      if (stopped) return;
      setStatus('reconnecting');
      if (attempts < 3) {
        timer = window.setTimeout(subscribe, 250 * 2 ** attempts++);
        return;
      }
      // The server can evict a finished stream. Only a saved result can settle
      // this run when its last message was missed.
      try {
        const summary = await client.summary(runId);
        if (stopped) return;
        if (summary.status !== 'running') {
          setIncomplete(true);
          finish({ type: 'finished', summary });
          return;
        }
      } catch {
        // Keep the run active until a retry can verify its state.
      }
      if (!stopped) setStatus('disconnected');
    }

    function subscribe() {
      if (stopped) return;
      try {
        socket = client.socket(runId, cursor);
      } catch {
        void recover();
        return;
      }
      socket.onopen = () => {
        if (!stopped) setStatus('connected');
      };
      socket.onmessage = (message) => {
        if (stopped) return;
        const { sequence, event } = JSON.parse(message.data) as {
          sequence: number;
          event: EngineEvent;
        };
        if (sequence <= cursor) return;
        if (sequence !== cursor + 1) setIncomplete(true);
        cursor = sequence;
        attempts = 0;
        if (event.type === 'finished') finish(event);
        else callback.current(event);
      };
      socket.onclose = () => void recover();
    }

    retry.current = () => {
      if (stopped || attempts < 3 || socket?.readyState === WebSocket.OPEN) return;
      attempts = 0;
      setStatus('reconnecting');
      subscribe();
    };
    subscribe();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      socket?.close();
    };
  }, [client, id]);

  return { status, incomplete, reconnect: () => retry.current() };
}
