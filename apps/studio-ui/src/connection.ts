import { hc } from 'hono/client';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { AppType, EngineEvent, RunInput, RunKind } from '@rebug/server';
import type { RebugBundle, WorkspaceBundleEntry } from '@rebug/protocol';
import { useEffect, useRef } from 'react';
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
    socket(id: string) {
      return new WebSocket(
        'ws://127.0.0.1:' +
          port +
          '/ws/runs/' +
          encodeURIComponent(id) +
          '?token=' +
          encodeURIComponent(token),
      );
    },
  };
}
export type Client = Awaited<ReturnType<typeof connect>>;

export function useRunEvents(
  client: Client,
  id: string | undefined,
  receive: (event: EngineEvent) => void,
  disconnected: () => void,
) {
  const callbacks = useRef({ receive, disconnected });
  useEffect(() => {
    callbacks.current = { receive, disconnected };
  });
  useEffect(() => {
    if (!id) return;
    const socket = client.socket(id);
    let closed = false;
    socket.onmessage = (e) => {
      const event = JSON.parse(e.data) as EngineEvent;
      if (closed) return;
      callbacks.current.receive(event);
      if (event.type === 'finished') {
        closed = true;
        socket.close();
      }
    };
    socket.onclose = () => {
      if (!closed) callbacks.current.disconnected();
    };
    return () => {
      closed = true;
      socket.close();
    };
  }, [client, id]);
}
