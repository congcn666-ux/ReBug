import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { packRebugBundle } from '@rebug/protocol';
import { buildBB01Fixture } from '../../engine/tests/e2e/bugbench-fixtures.js';
import { FileWorkspaceStore, startEngineServer } from '../src/index.js';

let dir: string;
let engine: Awaited<ReturnType<typeof startEngineServer>>;
let headers: Record<string, string>;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'rebug-server-'));
  engine = await startEngineServer({ store: new FileWorkspaceStore(dir) });
  headers = { Origin: engine.url, Authorization: 'Bearer ' + engine.token };
});
afterAll(async () => {
  await engine?.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

it('requires the launch token and an exact allowed HTTP origin', async () => {
  expect(engine.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  expect(engine.token).toMatch(/^[a-f0-9]{64}$/);
  const url = engine.url + '/api/bundles';
  for (const authorization of ['', 'Bearer ' + 'x'.repeat(64)]) {
    const response = await fetch(url, {
      headers: { Origin: engine.url, Authorization: authorization },
    });
    expect(response.status).toBe(401);
  }
  expect(
    (await fetch(url + '?token=' + engine.token, { headers: { Origin: engine.url } })).status,
  ).toBe(401);
  for (const origin of ['null', engine.url + '.invalid', 'https://example.test', '']) {
    expect((await fetch(url, { headers: { ...headers, Origin: origin } })).status).toBe(403);
  }
  expect((await fetch(url, { headers: { Authorization: headers.Authorization! } })).status).toBe(
    403,
  );
  const preflight = await fetch(url, {
    method: 'OPTIONS',
    headers: { Origin: 'http://tauri.localhost', 'Access-Control-Request-Method': 'GET' },
  });
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('Access-Control-Allow-Origin')).toBe('http://tauri.localhost');
});

it('rejects missing and incorrect credentials before WebSocket upgrade', async () => {
  function status(token: string, origin: string) {
    return new Promise<number>((done, reject) => {
      const ws = new WebSocket(
        engine.url.replace('http:', 'ws:') + '/ws/runs/test?token=' + token,
        { origin },
      );
      ws.on('unexpected-response', (_, response) => {
        response.resume();
        done(response.statusCode!);
      });
      ws.on('error', reject);
      ws.on('open', () => {
        ws.close();
        done(101);
      });
    });
  }
  expect(await status('', engine.url)).toBe(401);
  expect(await status('invalid', engine.url)).toBe(401);
  expect(await status(engine.token, 'https://example.test')).toBe(403);
});

it('imports, reads, generates and removes a recording only with credentials', async () => {
  const url = engine.url + '/api/bundles';
  const bundle = buildBB01Fixture('https://example.test');
  bundle.screenshots['failure.png'] = new Uint8Array([1, 2, 3]);
  const bytes = await packRebugBundle(bundle);
  const res = await fetch(url, { method: 'POST', headers, body: Buffer.from(bytes) });
  expect(res.status).toBe(201);
  const { id } = (await res.json()) as { id: string };
  expect(await (await fetch(url, { headers })).json()).toMatchObject([{ id, actionCount: 2 }]);
  const detail = await fetch(url + '/' + id + '/detail', { headers });
  expect(await detail.json()).toMatchObject({
    screenshots: { 'failure.png': 'AQID' },
    oracle: { kind: 'dom-state' },
  });
  const generated = await fetch(engine.url + '/api/codegen', {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ bundleId: id }),
  });
  expect(((await generated.json()) as { code: string }).code).toContain('createDeferred');
  expect((await fetch(url + '/' + id, { method: 'DELETE', headers })).status).toBe(200);
  expect((await fetch(url + '/' + id + '/detail', { headers })).status).toBe(404);
});
