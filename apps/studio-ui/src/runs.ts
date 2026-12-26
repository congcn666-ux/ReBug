import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { EngineEvent, RunInput, RunKind } from '@rebug/server';
import { watchRun, type Client, type StreamStatus } from './connection';

interface State {
  runId?: string;
  busy: boolean;
  cancelling: boolean;
  status: StreamStatus;
  incomplete: boolean;
  events: EngineEvent[];
  error?: string;
}

const idle: State = {
  busy: false,
  cancelling: false,
  status: 'connected',
  incomplete: false,
  events: [],
};

// Keep the stream alive across inspector changes without retaining a recording's
// screenshots, network bodies or React tree. Only the visible run subscribes to logs.
class Session {
  private state: State = { ...idle, busy: true };
  private listeners = new Set<() => void>();
  private stream?: ReturnType<typeof watchRun>;
  private disposed = false;
  constructor(
    private readonly client: Client,
    readonly kind: RunKind,
    readonly input: RunInput,
    private readonly finished: () => void,
  ) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private update(patch: Partial<State>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((listener) => listener());
  }

  async start() {
    try {
      const { runId } = await this.client.start(this.kind, this.input);
      if (this.disposed) return;
      this.update({ runId });
      this.stream = watchRun(
        this.client,
        runId,
        (event) => {
          const events = [...this.state.events, event];
          if (event.type !== 'finished') {
            this.update({ events });
            return;
          }
          this.update({ events, busy: false, cancelling: false, error: undefined });
          this.finished();
        },
        (status) => this.update({ status }),
        () => this.update({ incomplete: true }),
      );
    } catch (error) {
      if (this.disposed) return;
      this.update({ busy: false, error: error instanceof Error ? error.message : String(error) });
      this.finished();
    }
  }

  cancel = async () => {
    const { runId, busy, cancelling } = this.state;
    if (!runId || !busy || cancelling) return;
    this.update({ cancelling: true, error: undefined });
    try {
      await this.client.cancel(runId);
      if (this.state.status === 'disconnected') this.reconnect();
    } catch (error) {
      if (this.state.busy)
        this.update({
          cancelling: false,
          error: error instanceof Error ? error.message : String(error),
        });
    }
  };

  reconnect = () => this.stream?.reconnect();

  dispose() {
    this.disposed = true;
    this.stream?.dispose();
  }
}

const noSubscription = () => () => {};
const getIdle = () => idle;
export function useSession(session?: Session) {
  return useSyncExternalStore(session?.subscribe ?? noSubscription, session?.snapshot ?? getIdle);
}

export function useRuns(client: Client, refresh: () => Promise<void>) {
  const registry = useRef(new Map<string, Session>());
  const [sessions, setSessions] = useState(new Map<string, Session>());
  useEffect(() => {
    const all = registry.current;
    return () => {
      all.forEach((s) => s.dispose());
      all.clear();
    };
  }, []);

  function start(kind: RunKind, input: RunInput) {
    const all = registry.current;
    const previous = all.get(input.bundleId);
    if (previous?.snapshot().busy) return;
    previous?.dispose();
    all.delete(input.bundleId);
    const session = new Session(client, kind, input, () => {
      // Limit completed logs kept in memory. Never evict an active controller.
      all.delete(input.bundleId);
      all.set(input.bundleId, session);
      const completed = [...all].filter(([, s]) => !s.snapshot().busy);
      for (const [id, old] of completed.slice(0, -8)) {
        old.dispose();
        all.delete(id);
      }
      setSessions(new Map(all));
      void refresh();
    });
    all.set(input.bundleId, session);
    setSessions(new Map(all));
    void session.start();
  }

  return { sessions, start };
}

export type WorkspaceRuns = ReturnType<typeof useRuns>;
