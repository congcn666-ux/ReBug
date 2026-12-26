import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { packRebugBundle, WorkspaceIndexSchema } from '@rebug/protocol';
import { buildBB01Fixture } from '../../engine/tests/e2e/bugbench-fixtures.js';
import { FileWorkspaceStore } from '../src/index.js';

let dir: string;
let store: FileWorkspaceStore;
let archive: Uint8Array;
beforeEach(async () => {
  dir = await fs.mkdtemp(join(tmpdir(), 'rebug-store-'));
  vi.stubEnv('REBUG_HOME', dir);
  store = new FileWorkspaceStore();
  archive = await packRebugBundle(buildBB01Fixture('https://example.test'));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  if (dir) await fs.rm(dir, { recursive: true, force: true });
});

it('serializes 20 concurrent imports across instances without losing entries', async () => {
  const entries = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      new FileWorkspaceStore(dir).importBundle(archive, 'fixture-' + i),
    ),
  );
  const index = WorkspaceIndexSchema.parse(
    JSON.parse(await fs.readFile(join(dir, 'index.json'), 'utf8')),
  );
  expect(index.bundles).toHaveLength(20);
  expect(new Set(index.bundles.map((b) => b.id))).toEqual(new Set(entries.map((e) => e.id)));
  await Promise.all(entries.map((e, i) => store.updateConfig({ [e.id]: i })));
  expect(Object.keys(await store.getConfig())).toHaveLength(20);
});

it('keeps the previous index intact on rename failure and releases the lock', async () => {
  await store.init();
  const path = join(dir, 'index.json');
  const original = await fs.readFile(path, 'utf8');
  const rename = fs.rename;
  const spy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
    if (to === path) throw new Error('simulated interruption');
    await rename(from, to);
  });
  await expect(store.importBundle(archive)).rejects.toThrow('simulated interruption');
  spy.mockRestore();
  expect(await fs.readFile(path, 'utf8')).toBe(original);
  expect(await fs.readdir(join(dir, 'bundles'))).toEqual([]);
  expect((await fs.readdir(dir)).some((p) => p.endsWith('.tmp'))).toBe(false);
  await store.importBundle(archive);
  expect(await store.listBundles()).toHaveLength(1);
});

it('manages copies without using untrusted names as paths', async () => {
  const entry = await store.importBundle(archive, '../outside');
  expect((await store.readBundle(entry.id)).equals(archive)).toBe(true);
  await store.saveMinimized(entry.id, archive);
  expect((await store.readBundle(entry.id, true)).equals(archive)).toBe(true);
  await store.deleteBundle(entry.id);
  expect(await store.listBundles()).toEqual([]);
  expect(await fs.readdir(join(dir, 'bundles'))).toEqual([]);
  await expect(store.importBundle(new Uint8Array())).rejects.toThrow();
});

it('persists run artifacts and events, cleans only completed old run directories', async () => {
  const { id } = await store.importBundle(archive);
  const replay = await store.startRun(id, 'replay');
  const active = await store.startRun(id, 'minimize');
  await store.appendEvent(replay.run.id, { type: 'start' });
  await store.appendEvent(replay.run.id, { type: 'end' });
  expect(await fs.readFile(join(replay.directory, 'events.log.jsonl'), 'utf8')).toBe(
    '{"type":"start"}\n{"type":"end"}\n',
  );
  const artifacts = { trace: join(replay.directory, 'trace.zip') };
  await store.finishRun(replay.run.id, {
    status: 'completed',
    oracleStatus: 'REPRODUCED',
    artifacts,
  });
  expect(await new FileWorkspaceStore().getRun(replay.run.id)).toMatchObject({
    artifacts,
    kind: 'replay',
    oracleStatus: 'REPRODUCED',
  });
  const unknown = join(dir, 'runs', randomUUID());
  await fs.mkdir(unknown);
  expect(await store.cleanupRuns(new Date(0))).toEqual([]);
  expect(await store.cleanupRuns(new Date(Date.now() + 1000))).toEqual([replay.run.id]);
  expect((await store.getRun(active.run.id)).status).toBe('running');
  expect((await fs.stat(unknown)).isDirectory()).toBe(true);
  await expect(store.getRun('../escape')).rejects.toThrow('Invalid workspace ID');
});

it('updates verification state, invalidates a stale pass, and prevents duplicate finalization', async () => {
  const { id } = await store.importBundle(archive);
  for (const [verdict, expected] of [
    ['STILL_FAILING', 'still-failing'],
    ['FIXED', 'fixed'],
    ['BROKEN_TEST', 'unverified'],
  ] as const) {
    const { run } = await store.startRun(id, 'verify');
    const final = await store.finishRun(run.id, { status: 'completed', verdict });
    expect((await store.listBundles())[0]).toMatchObject({
      lastRunAt: final.finishedAt,
      lastVerifyStatus: expected,
    });
    await expect(store.finishRun(run.id, { status: 'cancelled' })).rejects.toThrow(
      'already finished',
    );
  }
});
