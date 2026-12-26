import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Page } from 'playwright';
import { expect, it } from 'vitest';
import {
  defineConfig,
  loadConfig,
  PluginHost,
  evaluateBugOracle,
  OracleSignalCollector,
} from '../src/index.js';
import { buildBB01Fixture } from './e2e/bugbench-fixtures.js';

it('combines custom privacy and matcher hooks with the default rules', () => {
  const host = new PluginHost(
    defineConfig({
      plugins: [
        { kind: 'privacy', name: 'staff', rules: { customKeyPatterns: [/employeeCode/i] } },
        { kind: 'matcher', name: 'version', normalizeUrl: (url) => url.replace('/v2/', '/api/') },
      ],
    }),
  );
  const bundle = buildBB01Fixture('https://example.test');
  bundle.snapshot.localStorage = {
    employeeCode: 'fixture-staff',
    password: 'fixture-password',
    color: 'blue',
  };
  const result = host.createSanitizer().sanitizeBundle(bundle);
  const storage = result.bundle.snapshot.localStorage;
  expect(storage.employeeCode).not.toBe('fixture-staff');
  expect(storage.password).not.toBe('fixture-password');
  expect(storage.color).toBe('blue');
  const matched = host.createMatcher(bundle.network).match({
    method: 'GET',
    url: bundle.network[0]!.url.replace('/api/', '/v2/') + '&timestamp=123',
  });
  expect(matched?.id).toBe('req_apple');
});

it('allows custom decisions, keeps observed errors, and falls back on null', async () => {
  const host = new PluginHost({
    plugins: [
      {
        kind: 'oracle',
        name: 'app',
        evaluate: async (_, oracle) =>
          oracle.kind === 'dom-state'
            ? {
                status: 'NOT_REPRODUCED',
                reason: 'app clear',
                newPageErrors: [],
                newHttp5xx: [],
              }
            : null,
      },
    ],
  });
  const collector = new OracleSignalCollector();
  collector.recordPageError('fixture error');
  const check = (complete: boolean) =>
    evaluateBugOracle(
      {} as Page,
      buildBB01Fixture('https://example.test').oracle,
      collector,
      { completedAllActions: complete },
      { pluginEvaluators: host.pluginOracleEvaluators },
    );
  expect(await check(true)).toMatchObject({
    reason: 'app clear',
    newPageErrors: [{ message: 'fixture error' }],
  });
  expect((await check(false)).status).toBe('INVALID');
  const builtin = await evaluateBugOracle(
    {} as Page,
    { kind: 'js-error', messagePattern: 'fixture error' },
    collector,
    { completedAllActions: true },
    { pluginEvaluators: host.pluginOracleEvaluators },
  );
  expect(builtin.status).toBe('REPRODUCED');
});

it('discovers TS before MJS before JSON only in the selected project', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'rebug-config-'));
  try {
    expect(await loadConfig(dir)).toEqual({});
    await writeFile(
      join(dir, 'rebug.config.json'),
      JSON.stringify({ privacy: { customKeyPatterns: ['staff'] } }),
    );
    expect((await loadConfig(dir)).privacy?.customKeyPatterns).toEqual([/staff/i]);
    await writeFile(join(dir, 'rebug.config.mjs'), "export default {replay:{defaultMode:'live'}}");
    expect((await loadConfig(dir)).replay?.defaultMode).toBe('live');
    await writeFile(
      join(dir, 'rebug.config.ts'),
      'const concurrency: number = 2; export default {replay:{concurrency}}',
    );
    expect((await loadConfig(dir)).replay?.concurrency).toBe(2);
    expect(() => defineConfig({ replay: { concurrency: 0 } })).toThrow(/concurrency/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
