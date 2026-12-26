import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';

const dir = await mkdtemp(join(tmpdir(), 'rebug-standalone-'));
try {
  await cp(new URL('../src-tauri/engine', import.meta.url), join(dir, 'engine'), {
    recursive: true,
  });
  const child = spawn(process.execPath, ['engine/main.mjs'], {
    cwd: dir,
    env: { ...process.env, REBUG_HOME: join(dir, 'home') },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(20000) }),
      once(child, 'exit').then(() => {
        throw new Error('Standalone engine exited before startup');
      }),
    ]);
    const { port, token } = JSON.parse(line);
    const url = 'http://127.0.0.1:' + port;
    const headers = { Origin: 'http://tauri.localhost', Authorization: 'Bearer ' + token };
    const bytes = await readFile(
      new URL('../../../examples/bugbench/fixtures/bb01.rebug', import.meta.url),
    );
    const res = await fetch(url + '/api/bundles', { method: 'POST', headers, body: bytes });
    assert.equal(res.status, 201);
    const { id } = await res.json();
    const gen = await fetch(url + '/api/codegen', {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ bundleId: id }),
    });
    assert.equal(gen.status, 200);
    assert.match((await gen.json()).code, /createDeferred/);
    console.log('Standalone engine: import and code generation passed');
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) {
      const done = once(child, 'exit');
      child.kill();
      await done;
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
