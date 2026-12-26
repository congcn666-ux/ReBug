import { join } from 'node:path';
import { z } from 'zod';
import type {
  ReplayStreamEvent,
  VerificationRound,
  MinimizationProgressEvent,
} from '@rebug/engine';
import {
  type FileWorkspaceStore,
  type RunKind,
  type RunResult,
  type RunSummary,
} from './workspace/index.js';

export const runInput = z
  .object({
    bundleId: z.string().uuid(),
    minimized: z.boolean().optional(),
    mode: z.enum(['mock', 'live']).optional(),
    target: z
      .string()
      .url()
      .regex(/^https?:\/\//i)
      .optional(),
    runs: z.number().int().positive().optional(),
    headless: z.boolean().optional(),
    slowMo: z.number().nonnegative().optional(),
    playbackRate: z.union([z.literal(0.5), z.literal(1), z.literal(2)]).optional(),
    concurrency: z.number().int().positive().optional(),
    maxTimeMs: z.number().int().positive().optional(),
    maxProbes: z.number().int().positive().optional(),
  })
  .strict();
export type RunInput = z.infer<typeof runInput>;
export type EngineEvent =
  | ReplayStreamEvent
  | { type: 'progress'; progress: MinimizationProgressEvent }
  | { type: 'round'; round: VerificationRound }
  | { type: 'finished'; summary: RunSummary };

type Listener = (data: string, sequence: number) => void;
interface Session {
  controller: AbortController;
  listeners: Set<Listener>;
  history: string[];
  sequence: number;
  task?: Promise<void>;
  terminal?: boolean;
  finished?: boolean;
}

export class RunManager {
  private readonly sessions = new Map<string, Session>();
  private closing = false;
  constructor(private readonly store: FileWorkspaceStore) {}

  subscribe(id: string, send: Listener, after = 0) {
    const session = this.sessions.get(id);
    if (!session || after > session.sequence || (session.finished && after === session.sequence))
      return;
    // History is a bounded tail. Keep sequence numbers stable as older events expire.
    const offset = session.sequence - session.history.length;
    for (let i = Math.max(0, after - offset); i < session.history.length; i++) {
      send(session.history[i]!, offset + i + 1);
    }
    session.listeners.add(send);
    return () => {
      session.listeners.delete(send);
    };
  }

  cancel(id: string) {
    const session = this.sessions.get(id);
    if (!session || session.terminal) return false;
    session.controller.abort();
    return true;
  }

  async close() {
    this.closing = true;
    const sessions = [...this.sessions.values()];
    for (const session of sessions) session.controller.abort();
    await Promise.allSettled(sessions.map((s) => s.task));
    this.sessions.clear();
  }

  async start(kind: RunKind, input: RunInput) {
    const bytes = await this.store.readBundle(input.bundleId, input.minimized);
    const { run, directory } = await this.store.startRun(input.bundleId, kind);
    if (this.closing) {
      await this.store.finishRun(run.id, { status: 'cancelled' });
      throw new Error('Server closing');
    }
    const session: Session = {
      controller: new AbortController(),
      listeners: new Set(),
      history: [],
      sequence: 0,
    };
    this.sessions.set(run.id, session);
    session.task = this.execute(session, run, directory, bytes, input);
    return { runId: run.id };
  }

  private async execute(
    session: Session,
    run: RunSummary,
    directory: string,
    bytes: Uint8Array,
    input: RunInput,
  ) {
    let log = Promise.resolve();
    let logFailed = false;
    const publish = (event: EngineEvent) => {
      const data = JSON.stringify(event);
      if (event.type === 'finished') session.finished = true;
      session.sequence++;
      session.history.push(data);
      if (session.history.length > 512) session.history.shift();
      for (const send of session.listeners) {
        try {
          send(data, session.sequence);
        } catch {
          session.listeners.delete(send);
        }
      }
      log = log
        .then(() => this.store.appendEvent(run.id, event))
        .catch(() => {
          logFailed = true;
        });
    };
    const signal = session.controller.signal;
    const { Replayer, FixVerifier, Minimizer } = await import('@rebug/engine');
    const common = {
      mode: input.mode,
      targetBaseUrl: input.target,
      headless: input.headless,
      signal,
    };
    let result: RunResult;
    try {
      if (run.kind === 'replay') {
        const replay = await new Replayer().replayArchive(bytes, {
          ...common,
          slowMo: input.slowMo,
          playbackRate: input.playbackRate,
          onEvent: publish,
          screenshotPath: join(directory, 'screenshots', 'final.png'),
        });
        result = {
          status: 'completed',
          oracleStatus: replay.status,
          stats: { actionsExecuted: replay.actionsExecuted, actionsTotal: replay.actionsTotal },
          artifacts: replay.screenshotPath ? { final: replay.screenshotPath } : {},
        };
      } else if (run.kind === 'minimize') {
        const min = await new Minimizer().minimizeArchive(bytes, {
          ...common,
          concurrency: input.concurrency,
          maxProbes: input.maxProbes,
          maxTimeMs: input.maxTimeMs,
          onProgress: (progress) => publish({ type: 'progress', progress }),
        });
        signal.throwIfAborted();
        const minimized = await this.store.saveMinimized(run.bundleId, min.archiveBytes);
        result = {
          status: 'completed',
          artifacts: { minimized },
          stats: {
            originalActionCount: min.originalActionCount,
            minimizedActionCount: min.minimizedActionCount,
            reductionRatio: min.reductionRatio,
            probesUsed: min.probesUsed,
            requiredRaceEdges: min.requiredRaceEdges,
          },
        };
      } else {
        const report = await new FixVerifier().verifyArchive(bytes, {
          ...common,
          runs: input.runs,
          outputDir: join(directory, 'screenshots'),
          onEvent: publish,
          onRound: (round) => publish({ type: 'round', round }),
        });
        result = {
          status: 'completed',
          verdict: report.verdict,
          stats: { passedRuns: report.passedRuns, requestedRuns: report.requestedRuns },
          artifacts: {
            ...(report.originalScreenshotPath ? { original: report.originalScreenshotPath } : {}),
            ...(report.finalScreenshotPath ? { final: report.finalScreenshotPath } : {}),
          },
        };
      }
    } catch (error) {
      result = { status: 'failed', error: error instanceof Error ? error.message : String(error) };
    }
    await log;
    if (logFailed) result = { status: 'failed', error: 'Could not persist run events' };
    if (signal.aborted) result = { status: 'cancelled' };
    session.terminal = true;
    try {
      const summary = await this.store.finishRun(run.id, result);
      publish({ type: 'finished', summary });
    } catch {
      publish({
        type: 'finished',
        summary: { ...run, status: 'failed', error: 'Could not persist run summary' },
      });
    }
    await log;
    // Keep recent completed runs available for late WebSocket subscribers.
    const done = [...this.sessions].filter(([, s]) => s.terminal);
    for (const [id] of done.slice(0, -32)) this.sessions.delete(id);
  }
}
