import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { WebSocket } from 'ws';
import { expect, it } from 'vitest';
import { packRebugBundle } from '@rebug/protocol';
import { startBugBenchServer } from '../../../../examples/bugbench/server/index.js';
import { buildBB01Fixture } from '../../../engine/tests/e2e/bugbench-fixtures.js';
import {
  FileWorkspaceStore,
  startEngineServer,
  type EngineEvent,
  type RunInput,
} from '../../src/index.js';

it('streams authorized BB-01 replay, minimization, verification and cancellation through WebSocket', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-stream-'));
  const store = new FileWorkspaceStore(dir);
  const engine = await startEngineServer({ store });
  const server = await startBugBenchServer({
    port: 0,
    staticDir: resolve('examples/bugbench/dist'),
    delayScale: 0.2,
  });
  const headers = { Origin: engine.url, Authorization: 'Bearer ' + engine.token };
  const post = async (path: string, body: unknown) =>
    fetch(engine.url + '/api/' + path, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  async function start(kind: string, input: RunInput) {
    const res = await post('runs/' + kind, input);
    expect(res.status).toBe(202);
    return ((await res.json()) as { runId: string }).runId;
  }
  function collect(id: string, after?: number) {
    return new Promise<EngineEvent[]>((done, reject) => {
      const events: EngineEvent[] = [];
      const ws = new WebSocket(
        engine.url.replace('http:', 'ws:') +
          '/ws/runs/' +
          id +
          '?token=' +
          engine.token +
          (after === undefined ? '' : '&after=' + after),
        { origin: engine.url },
      );
      const timeout = setTimeout(() => {
        ws.terminate();
        reject(new Error('Stream timeout'));
      }, 25000);
      ws.on('error', reject);
      ws.on('message', (data) => {
        const message = JSON.parse(data.toString());
        if (after !== undefined && message.sequence !== after + events.length + 1) {
          reject(new Error('Unexpected event sequence'));
          ws.close();
          return;
        }
        const event = (after === undefined ? message : message.event) as EngineEvent;
        events.push(event);
        if (event.type === 'finished') {
          done(events);
          ws.close();
        }
      });
      ws.on('close', () => {
        clearTimeout(timeout);
        reject(new Error('Early close'));
      });
    });
  }
  try {
    const bundle = buildBB01Fixture(server.url);
    bundle.oracle = {
      kind: 'custom-script',
      predicateSource: `
      const input = document.querySelector('[data-testid="search-input"]');
      const list = document.querySelector('[data-testid="search-result-list"]');
      return input.value==='苹果手机' && list.textContent.includes('红富士苹果');
    `,
    };
    const res = await fetch(engine.url + '/api/bundles', {
      method: 'POST',
      headers,
      body: Buffer.from(await packRebugBundle(bundle)),
    });
    expect(res.status).toBe(201);
    const { id: bundleId } = (await res.json()) as { id: string };
    expect((await post('runs/verify', { bundleId, runs: 0 })).status).toBe(400);
    const replay = await start('replay', { bundleId, playbackRate: 2 });
    const events = await collect(replay);
    expect(events.filter((e) => e.type === 'action-done')).toHaveLength(2);
    expect(
      events.filter((e) => e.type === 'barrier' && e.event.type === 'request-fulfilled'),
    ).toHaveLength(2);
    expect(events.at(-1)).toMatchObject({
      type: 'finished',
      summary: { status: 'completed', oracleStatus: 'REPRODUCED' },
    });
    expect(await collect(replay)).toEqual(events);
    expect(await collect(replay, 0)).toEqual(events);
    expect(await collect(replay, 2)).toEqual(events.slice(2));
    expect(await collect(replay, events.length - 1)).toEqual(events.slice(-1));
    await expect(collect(replay, -1)).rejects.toThrow('Early close');
    await expect(collect(replay, events.length)).rejects.toThrow('Early close');
    await expect(collect(replay, events.length + 1)).rejects.toThrow('Early close');
    const summary = await post('runs/' + replay + '/summary', {});
    expect(await summary.json()).toEqual(await store.getRun(replay));
    expect((await post('runs/bad/summary', {})).status).toBe(400);
    expect((await post('runs/' + bundleId + '/summary', {})).status).toBe(404);
    expect(
      (await fetch(engine.url + '/api/runs/' + replay + '/summary', { method: 'POST' })).status,
    ).toBe(401);
    const image = await post('runs/' + replay + '/screenshot/final', {});
    expect(((await image.json()) as { image: string }).image).toMatch(/^iVBOR/);
    expect((await post('runs/' + replay + '/screenshot/other', {})).status).toBe(400);
    expect(await readFile(join(dir, 'runs', replay, 'events.log.jsonl'), 'utf8')).toContain(
      'replay-finished',
    );
    const min = await collect(await start('minimize', { bundleId }));
    expect(min.some((e) => e.type === 'progress')).toBe(true);
    expect(min.at(-1)).toMatchObject({
      summary: { stats: { requiredRaceEdges: 1, minimizedActionCount: 2 } },
    });
    const verify = await collect(
      await start('verify', {
        bundleId,
        minimized: true,
        target: server.url + '?mode=fixed',
        runs: 2,
      }),
    );
    expect(verify.at(-1)).toMatchObject({
      summary: { verdict: 'FIXED', stats: { passedRuns: 2 } },
    });
    const cancelled = await start('verify', { bundleId, runs: 5 });
    expect(await (await post('runs/' + cancelled + '/cancel', {})).json()).toEqual({
      cancelled: true,
    });
    expect((await collect(cancelled)).at(-1)).toMatchObject({ summary: { status: 'cancelled' } });
  } finally {
    await engine.close();
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
