import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { packRebugBundle } from '@rebug/protocol';
import { startBugBenchServer } from '../../../../examples/bugbench/server/index.js';
import { buildBB01Fixture } from '../../../engine/tests/e2e/bugbench-fixtures.js';

it('runs the installed CLI entry through BB-01 replay, minimize, generate and verify', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'rebug-cli-'));
  const server = await startBugBenchServer({
    port: 0,
    staticDir: resolve('examples/bugbench/dist'),
    delayScale: 0.2,
  });
  const cli = resolve('packages/cli/dist/cli.mjs');
  const run = async (exit: number, ...args: string[]) => {
    const result = await promisify(execFile)(process.execPath, [cli, ...args, '--json'], {
      cwd,
      env: { ...process.env, REBUG_HOME: join(cwd, 'workspace') },
      timeout: 45000,
    })
      .then((data) => ({ ...data, code: 0 }))
      .catch((error: Error & { stdout: string; stderr: string; code: number }) => error);
    expect(result.code, result.stderr + ' ' + result.stdout).toBe(exit);
    return JSON.parse(result.stdout);
  };
  try {
    const bundle = buildBB01Fixture('https://example.test');
    bundle.oracle = {
      kind: 'custom-script',
      predicateSource: `
      const input = document.querySelector('[data-testid="search-input"]');
      const list = document.querySelector('[data-testid="search-result-list"]');
      if (!input || !list) throw new Error('Missing search UI');
      return input.value === '苹果手机' && list.textContent.includes('红富士苹果');
    `,
    };
    const file = 'race.rebug';
    await writeFile(join(cwd, file), await packRebugBundle(bundle));
    await writeFile(
      join(cwd, 'rebug.config.ts'),
      `
      export default { plugins: [{kind:'codegen',name:'label',transform:(code:string) => '// CLI hook\\n'+code}] };
    `,
    );
    const target = ['--target', server.url];
    expect(await run(0, 'replay', file, ...target)).toMatchObject({ status: 'REPRODUCED' });
    const min = await run(
      0,
      'minimize',
      file,
      ...target,
      '--concurrency',
      '2',
      '--max-time',
      '35',
      '--max-probes',
      '20',
      '-o',
      'compact.min.rebug',
    );
    expect(min).toMatchObject({ minimizedActionCount: 2, requiredRaceEdges: 1 });
    const spec = await run(
      0,
      'generate',
      min.output,
      ...target,
      '--mode',
      'mock',
      '-o',
      'out/bug.spec.ts',
    );
    const code = await readFile(spec.output, 'utf8');
    expect(code).toContain('// CLI hook');
    expect(code).toContain('Required: req_iphone -> req_apple');
    expect(await run(1, 'verify', min.output, ...target, '--runs', '1')).toMatchObject({
      verdict: 'STILL_FAILING',
    });
    expect(
      await run(
        0,
        'verify',
        min.output,
        '--target',
        server.url + '?mode=fixed',
        '--mode',
        'mock',
        '--runs',
        '2',
      ),
    ).toMatchObject({ verdict: 'FIXED', passedRuns: 2 });
    bundle.actions[0]!.locator = undefined;
    await writeFile(join(cwd, 'broken.rebug'), await packRebugBundle(bundle));
    expect(await run(2, 'verify', 'broken.rebug', ...target, '--runs', '1')).toMatchObject({
      verdict: 'BROKEN_TEST',
    });
  } finally {
    await server.close();
    await rm(cwd, { recursive: true, force: true });
  }
}, 90000);
