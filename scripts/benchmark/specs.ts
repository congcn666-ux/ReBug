import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm, mkdir, symlink, realpath } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import { generatePlaywrightTest } from '@rebug/codegen';
import type { RebugBundle } from '@rebug/protocol';

const run = promisify(execFile);
const require = createRequire(import.meta.url);
type Outcome = { status: string; error?: { message: string } };
type Suite = { specs: { title: string; tests: { results: Outcome[] }[] }[] };

export async function checkSpecs(
  fixtures: RebugBundle[],
  url: string,
  mockUrl: string,
  channel: string,
) {
  // The exported files get a clean project with only Playwright and Node typings.
  const cwd = await mkdtemp(join(tmpdir(), 'rebug-specs-'));
  try {
    for (const name of ['@playwright/test', '@types/node']) {
      const source = await realpath(dirname(require.resolve(name + '/package.json')));
      const destination = join(cwd, 'node_modules', name);
      await mkdir(dirname(destination), { recursive: true });
      await symlink(source, destination, 'junction');
    }
    await writeFile(
      join(cwd, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          skipLibCheck: true,
        },
        include: ['*.spec.ts'],
      }),
    );
    await writeFile(
      join(cwd, 'playwright.config.cjs'),
      'module.exports = ' +
        JSON.stringify({
          use: { channel: channel === 'chromium' ? undefined : channel, headless: true },
          workers: 2,
          expect: { timeout: 1200 },
          timeout: 10000,
        }),
    );
    const targets = new Map<string, string>();
    for (const bundle of fixtures) {
      const oracle = bundle.oracle;
      const evidence =
        oracle.kind === 'dom-state'
          ? oracle.expectedBadValue
          : oracle.kind === 'js-error'
            ? oracle.messagePattern
            : null;
      if (!evidence) throw Error('No expected failure evidence');
      for (const mode of ['mock', 'live'] as const)
        for (const state of ['buggy', 'fixed']) {
          const title = [state, mode, bundle.manifest.bundleId].join('-');
          const { code } = await generatePlaywrightTest(bundle, {
            title,
            mode,
            targetBaseUrl: (mode === 'mock' ? mockUrl : url) + '?mode=' + state,
          });
          await writeFile(join(cwd, title + '.spec.ts'), code);
          targets.set(title, evidence);
        }
    }
    await run(process.execPath, [require.resolve('typescript/bin/tsc'), '--noEmit'], {
      cwd,
      windowsHide: true,
    });
    const result = await run(
      process.execPath,
      [require.resolve('@playwright/test/cli'), 'test', '--reporter=json'],
      {
        cwd,
        windowsHide: true,
        timeout: 180000,
        maxBuffer: 16e6,
      },
    ).catch((error: Error & { code: number; stdout: string }) => {
      if (error.code !== 1 || !error.stdout) throw error;
      return error;
    });
    const report: { errors: unknown[]; suites: Suite[] } = JSON.parse(result.stdout);
    if (report.errors.length) throw Error('Playwright project errors');
    const outcomes = new Map<string, Outcome>();
    for (const suite of report.suites)
      for (const spec of suite.specs) {
        const runs = spec.tests.flatMap((t) => t.results);
        if (!targets.has(spec.title) || outcomes.has(spec.title) || runs.length !== 1)
          throw Error('Unexpected test report');
        outcomes.set(spec.title, runs[0]!);
      }
    const failed: string[] = [];
    for (const [title, evidence] of targets) {
      const test = outcomes.get(title);
      const passed = title.startsWith('fixed-')
        ? test?.status === 'passed'
        : test?.status === 'failed' && test.error?.message.includes(evidence);
      if (!passed) {
        failed.push(title);
        console.error(title, test?.status, test?.error?.message.slice(0, 180));
      }
    }
    const pairs = targets.size / 2;
    const rate = 1 - new Set(failed.map((name) => name.slice(name.indexOf('-') + 1))).size / pairs;
    return { tsc: true, pairs, rate, failed };
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}
