import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { FileWorkspaceStore, startEngineServer } from '../src/index.js';

it('serves Studio and exchanges a single-use launch fragment only from its own origin', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-session-'));
  await writeFile(join(dir, 'index.html'), '<title>Studio</title>');
  const server = await startEngineServer({
    studioDir: dir,
    store: new FileWorkspaceStore(join(dir, 'home')),
  });
  try {
    const { url, studioUrl } = server;
    const html = await (await fetch(studioUrl!)).text();
    expect(html).toBe('<title>Studio</title>');
    expect(html).not.toContain(server.token);
    const body = new URLSearchParams(new URL(studioUrl!).hash.slice(1)).get('launch')!;
    const exchange = (Origin: string) =>
      fetch(url + '/studio/session', { method: 'POST', headers: { Origin }, body });
    expect((await exchange('https://example.test')).status).toBe(403);
    const session = await exchange(url);
    expect(session.status).toBe(200);
    expect(((await session.json()) as { token: string }).token === server.token).toBe(true);
    expect((await exchange(url)).status).toBe(401);
    expect((await fetch(url + '/api/bundles/list', { method: 'POST' })).status).toBe(401);
  } finally {
    await server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
