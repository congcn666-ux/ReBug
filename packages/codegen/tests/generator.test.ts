import { expect, it } from 'vitest';
import { PluginHost } from '@rebug/engine';
import {
  buildBB01Fixture,
  buildBB03Fixture,
  buildBB06Fixture,
} from '../../engine/tests/e2e/bugbench-fixtures.js';
import { generatePlaywrightTest } from '../src/index.js';

it('releases only the ordering hold when a fix disables a submit button', async () => {
  const { code } = await generatePlaywrightTest(buildBB06Fixture('https://example.test'));
  expect(code).toContain('.isDisabled()');
  expect(code).toContain('if (!started.has(id)) holds.get(id)?.resolve()');
  expect(code.match(/\.click\(\)/g)).toHaveLength(2);
  expect(code).toContain('Array.from(gates.values()');
});

it('runs codegen hooks in order before formatting', async () => {
  const plugins = new PluginHost({
    plugins: [
      { kind: 'codegen', name: 'annotate', transform: async (code) => '// project-tag\n' + code },
      {
        kind: 'codegen',
        name: 'replace',
        transform: (code) => code.replace('project-tag', 'checked'),
      },
    ],
  });
  const { code } = await generatePlaywrightTest(buildBB03Fixture('https://example.test'), {
    plugins,
  });
  expect(code.startsWith('// checked')).toBe(true);
});

it('escapes recorded text and checks that the list exists before excluding stale content', async () => {
  const bundle = buildBB01Fixture('https://example.test');
  bundle.manifest.bundleId = '../input\nthrow Error()';
  bundle.actions[0]!.value = "' ); throw Error(); //";
  const { fileName, code } = await generatePlaywrightTest(bundle);
  expect(fileName).not.toMatch(/[./\\].*\.spec/);
  expect(code).toContain('// ReBug source: ../input throw Error().rebug');
  expect(code).toContain(`fill("' ); throw Error(); //")`);
  expect(code).toContain('toBeAttached()');
  expect(code.indexOf('toBeAttached()')).toBeLessThan(code.indexOf('not.toContainText'));
  expect(code).not.toContain('@rebug/');
});

it('requires the named HTTP endpoint and rejects 5xx and the original bad codes', async () => {
  const bundle = buildBB01Fixture('https://example.test');
  bundle.oracle = { kind: 'http-error', urlPattern: '/api/search', statusCodes: [409] };
  const { code } = await generatePlaywrightTest(bundle, { mode: 'live' });
  expect(code).toContain('expect(statuses.length).toBeGreaterThan(0)');
  expect(code).toContain('expect(status).toBeLessThan(500)');
  expect(code).toContain('expect([409]).not.toContain(status)');
  expect(code).not.toContain('route.fulfill');
});

it('uses direct semantic steps and no routes for the form crash', async () => {
  const { code } = await generatePlaywrightTest(buildBB03Fixture('https://example.test'));
  expect(code).toContain("getByTestId('bb03-coupon').selectOption('VIP99')");
  expect(code).toContain('expect(pageErrors).toEqual([])');
  expect(code).not.toMatch(/createDeferred|page.route/);
});
