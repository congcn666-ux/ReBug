import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { launchReplayBrowser } from '@rebug/engine';
import { startBugBenchServer } from '../../../../examples/bugbench/server/index.js';
import { buildBB01Fixture, buildBB03Fixture } from '../../../engine/tests/e2e/bugbench-fixtures.js';
import { generatePlaywrightTest } from '../../src/index.js';

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const runner = require.resolve('@playwright/test/cli');

it('strictly compiles exported specs and checks the exact Playwright failures and fixes twice', async () => {
  const { browser, channelUsed } = await launchReplayBrowser({ headless: true });
  await browser.close();
  const server = await startBugBenchServer({
    port: 0,
    staticDir: resolve('examples/bugbench/dist'),
    delayScale: 0.2,
  });
  const cwd = await mkdtemp(resolve('packages/codegen/generated-'));
  try {
    await writeFile(
      join(cwd, 'playwright.config.cjs'),
      'module.exports = ' +
        JSON.stringify({
          use: { channel: channelUsed === 'chromium' ? undefined : channelUsed, headless: true },
          workers: 2,
          expect: { timeout: 1200 },
          timeout: 12000,
        }),
    );
    await writeFile(
      join(cwd, 'tsconfig.json'),
      JSON.stringify({
        extends: '../../../tsconfig.base.json',
        compilerOptions: { noEmit: true },
        include: ['*.spec.ts'],
      }),
    );
    const expectedTitles: string[] = [];
    for (const state of ['buggy', 'fixed']) {
      for (const mode of ['mock', 'live'] as const) {
        for (const make of [buildBB01Fixture, buildBB03Fixture]) {
          const fixture = make('https://example.test');
          const title = state + '-' + mode + '-' + fixture.manifest.bundleId;
          expectedTitles.push(title, title);
          const { code } = await generatePlaywrightTest(fixture, {
            title,
            mode,
            targetBaseUrl: server.url + '?mode=' + state,
          });
          await writeFile(join(cwd, title + '.spec.ts'), code);
        }
      }
    }
    await run(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit', '--strict'], {
      cwd,
    });
    const result = await run(
      process.execPath,
      [runner, 'test', '--reporter=json', '--repeat-each=2'],
      { cwd, maxBuffer: 8_000_000, timeout: 90000 },
    ).catch((err: Error & { code: number; stdout: string; stderr: string }) => {
      if (err.code !== 1 || !err.stdout) throw err;
      return err;
    });
    type Outcome = { status: string; error?: { message: string } };
    type Suite = { specs: { title: string; tests: { results: Outcome[] }[] }[] };
    const report: { errors: unknown[]; suites: Suite[] } = JSON.parse(result.stdout);
    expect(report.errors).toEqual([]);
    const runs = report.suites.flatMap((s) =>
      s.specs.flatMap((spec) =>
        spec.tests.flatMap((t) => t.results.map((outcome) => ({ title: spec.title, ...outcome }))),
      ),
    );
    expect(runs.map((r) => r.title).sort()).toEqual(expectedTitles.sort());
    for (const { title, status, error } of runs) {
      if (title.startsWith('fixed-')) {
        expect(status, title + ' ' + error?.message).toBe('passed');
      } else {
        expect(status, title).toBe('failed');
        expect(error?.message, title).toContain(
          title.includes('bb01') ? '红富士苹果' : "reading 'discount'",
        );
      }
    }
  } finally {
    await server.close();
    await rm(cwd, { recursive: true, force: true });
  }
}, 120000);
