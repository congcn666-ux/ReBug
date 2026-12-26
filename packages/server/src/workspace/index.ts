import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import {
  unpackRebugBundle,
  WorkspaceIndexSchema,
  type WorkspaceBundleEntry,
  type WorkspaceIndex,
} from '@rebug/protocol';
import { atomicWrite, ensureJson, exclusive, writeJson } from './atomic.js';

const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
function checkedId(id: string) {
  if (!idPattern.test(id)) throw new Error('Invalid workspace ID');
  return id;
}

export type RunKind = 'replay' | 'minimize' | 'verify';
export interface RunResult {
  status: 'completed' | 'cancelled' | 'failed';
  verdict?: 'FIXED' | 'STILL_FAILING' | 'BROKEN_TEST';
  oracleStatus?: import('@rebug/protocol').OracleStatus;
  stats?: Record<string, number>;
  error?: string;
  artifacts?: Record<string, string>;
}
export interface RunSummary extends Omit<RunResult, 'status'> {
  id: string;
  bundleId: string;
  kind: RunKind;
  status: RunResult['status'] | 'running';
  startedAt: string;
  finishedAt?: string;
  elapsedMs?: number;
}

export class FileWorkspaceStore {
  readonly root: string;
  private readonly indexPath: string;
  private readonly configPath: string;

  constructor(root = process.env.REBUG_HOME || join(homedir(), '.rebug')) {
    this.root = resolve(root);
    this.indexPath = join(this.root, 'index.json');
    this.configPath = join(this.root, 'config.json');
  }

  private locked<T>(task: () => Promise<T>) {
    return exclusive(this.root, async () => {
      await fs.mkdir(join(this.root, 'bundles'), { recursive: true });
      await fs.mkdir(join(this.root, 'runs'), { recursive: true });
      await ensureJson(this.indexPath, { version: 1, bundles: [] });
      await ensureJson(this.configPath, {});
      return task();
    });
  }

  async init() {
    await this.locked(() => this.index());
  }

  private async index() {
    return WorkspaceIndexSchema.parse(JSON.parse(await fs.readFile(this.indexPath, 'utf8')));
  }

  private save(index: WorkspaceIndex) {
    return writeJson(this.indexPath, WorkspaceIndexSchema.parse(index));
  }

  private entry(index: WorkspaceIndex, id: string) {
    const entry = index.bundles.find((b) => b.id === id);
    if (!entry) throw new Error('Bundle not found');
    return entry;
  }

  private archivePath(id: string, minimized = false) {
    return join(this.root, 'bundles', checkedId(id) + (minimized ? '.min.rebug' : '.rebug'));
  }

  getConfig() {
    return this.locked(
      async () => JSON.parse(await fs.readFile(this.configPath, 'utf8')) as Record<string, unknown>,
    );
  }

  updateConfig(changes: Record<string, unknown>) {
    return this.locked(async () => {
      const current = JSON.parse(await fs.readFile(this.configPath, 'utf8'));
      await writeJson(this.configPath, { ...current, ...changes });
    });
  }

  listBundles() {
    return this.locked(async () => (await this.index()).bundles);
  }

  async importBundle(bytes: Uint8Array, name?: string) {
    const copy = Buffer.from(bytes);
    const { manifest, oracle, actions, causalGraph } = await unpackRebugBundle(copy);
    const id = randomUUID();
    const filePath = this.archivePath(id);
    const entry: WorkspaceBundleEntry = {
      id,
      filePath,
      name: name?.trim() || manifest.title || manifest.bundleId,
      addedAt: new Date().toISOString(),
      siteOrigin: manifest.siteOrigin,
      oracleKind: oracle.kind,
      actionCount: actions.length,
      raceEdgeCount: causalGraph.responseOrderEdges.filter((e) => e.required || e.isInversion)
        .length,
      lastVerifyStatus: 'unverified',
    };
    return this.locked(async () => {
      const index = await this.index();
      index.bundles.unshift(entry);
      await atomicWrite(filePath, copy);
      try {
        await this.save(index);
      } catch (error) {
        await fs.rm(filePath, { force: true });
        throw error;
      }
      return entry;
    });
  }

  readBundle(id: string, minimized = false) {
    return this.locked(async () => {
      const entry = this.entry(await this.index(), id);
      if (minimized && !entry.minimizedPath) throw new Error('Minimized bundle not found');
      return fs.readFile(this.archivePath(id, minimized));
    });
  }

  async saveMinimized(id: string, bytes: Uint8Array) {
    const copy = Buffer.from(bytes);
    await unpackRebugBundle(copy);
    return this.locked(async () => {
      const index = await this.index();
      const entry = this.entry(index, id);
      const path = this.archivePath(id, true);
      await atomicWrite(path, copy);
      entry.minimizedPath = path;
      await this.save(index);
      return path;
    });
  }

  private runDir(id: string) {
    return join(this.root, 'runs', checkedId(id));
  }

  startRun(bundleId: string, kind: RunKind) {
    return this.locked(async () => {
      this.entry(await this.index(), bundleId);
      const id = randomUUID();
      const directory = this.runDir(id);
      const run: RunSummary = {
        id,
        bundleId,
        kind,
        startedAt: new Date().toISOString(),
        status: 'running',
        artifacts: {},
      };
      await fs.mkdir(directory);
      await fs.mkdir(join(directory, 'screenshots'));
      await writeJson(join(directory, 'summary.json'), run);
      return { run, directory };
    });
  }

  private async summary(id: string): Promise<RunSummary> {
    const data = JSON.parse(await fs.readFile(join(this.runDir(id), 'summary.json'), 'utf8'));
    if (data.id !== id || !idPattern.test(data.bundleId)) throw new Error('Invalid run summary');
    return data;
  }

  getRun(id: string) {
    return this.locked(() => this.summary(id));
  }

  readScreenshot(id: string, kind: 'original' | 'final') {
    return this.locked(async () => {
      const run = await this.summary(id);
      const path = run.artifacts?.[kind];
      if (!path) return null;
      const directory = await fs.realpath(join(this.runDir(id), 'screenshots'));
      const file = await fs.realpath(path);
      if (!file.startsWith(directory + sep) || !file.endsWith('.png')) return null;
      return fs.readFile(file);
    });
  }

  appendEvent(id: string, event: unknown) {
    return this.locked(async () => {
      await fs.appendFile(join(this.runDir(id), 'events.log.jsonl'), JSON.stringify(event) + '\n');
    });
  }

  finishRun(id: string, result: RunResult) {
    return this.locked(async () => {
      const run = await this.summary(id);
      if (run.status !== 'running') throw new Error('Run already finished');
      const index = await this.index();
      const entry = index.bundles.find((e) => e.id === run.bundleId);
      const finishedAt = new Date().toISOString();
      const summary: RunSummary = {
        ...run,
        ...result,
        finishedAt,
        elapsedMs: Math.max(0, Date.parse(finishedAt) - Date.parse(run.startedAt)),
      };
      await writeJson(join(this.runDir(id), 'summary.json'), summary);
      if (entry) {
        entry.lastRunAt = finishedAt;
        if (run.kind === 'verify') {
          entry.lastVerifyStatus =
            result.status === 'completed' && result.verdict === 'FIXED'
              ? 'fixed'
              : result.verdict === 'STILL_FAILING'
                ? 'still-failing'
                : 'unverified';
        }
        await this.save(index);
      }
      return summary;
    });
  }

  cleanupRuns(before: Date) {
    return this.locked(async () => {
      const removed: string[] = [];
      for (const dir of await fs.readdir(join(this.root, 'runs'), { withFileTypes: true })) {
        if (!dir.isDirectory() || !idPattern.test(dir.name)) continue;
        const run = await this.summary(dir.name).catch(() => undefined);
        if (!run?.finishedAt || !['completed', 'cancelled', 'failed'].includes(run.status))
          continue;
        if (Date.parse(run.finishedAt) < before.getTime()) {
          await fs.rm(this.runDir(dir.name), { recursive: true });
          removed.push(dir.name);
        }
      }
      return removed;
    });
  }

  deleteBundle(id: string) {
    return this.locked(async () => {
      const index = await this.index();
      const entry = this.entry(index, id);
      const path = this.archivePath(entry.id);
      index.bundles = index.bundles.filter((b) => b.id !== id);
      await this.save(index);
      await fs.rm(path, { force: true });
      await fs.rm(this.archivePath(id, true), { force: true });
    });
  }
}
