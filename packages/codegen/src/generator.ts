import { format } from 'prettier';
import type { RebugBundle } from '@rebug/protocol';
import {
  buildTestIR,
  type GenerateOptions,
  type PlaywrightTestIR,
  type mapLocator,
} from './ir/index.js';
import { renderNetwork } from './templates/network.js';

export interface GeneratedTestFile {
  fileName: string;
  code: string;
}

const quote = JSON.stringify;
function locator(loc: ReturnType<typeof mapLocator>) {
  if (loc.method === 'getByRole') {
    const name = loc.name === undefined ? '' : ', { name: ' + quote(loc.name) + ', exact: true }';
    return `page.getByRole(${quote(loc.value)} as Parameters<typeof page.getByRole>[0]${name})`;
  }
  const exact =
    loc.method === 'getByLabel' || loc.method === 'getByPlaceholder' ? ', { exact: true }' : '';
  return `page.${loc.method}(${quote(loc.value)}${exact})`;
}

type Step = PlaywrightTestIR['actions'][number];

function renderAction(a: Step) {
  if (a.kind === 'navigate')
    return `if (page.url() !== ${quote(a.url)}) await page.goto(${quote(a.url)});`;
  if (a.kind === 'scroll')
    return a.scrollPos
      ? `await page.evaluate(() => window.scrollTo(${a.scrollPos.x}, ${a.scrollPos.y}));`
      : '';
  if (!a.locator) throw new Error('Missing locator for action ' + a.id);
  const target = 'await ' + locator(a.locator);
  const value = quote(a.value ?? '');
  switch (a.kind) {
    case 'click':
    case 'dblclick':
      return `${target}.${a.kind}(${a.modifiers ? quote({ modifiers: a.modifiers }) : ''});`;
    case 'fill':
      return `${target}.fill(${value});`;
    case 'select':
      return `${target}.selectOption(${value});`;
    case 'check':
      return `${target}.${a.value === 'false' ? 'uncheck' : 'check'}();`;
    case 'keydown':
      return `${target}.press(${value});`;
    case 'submit':
      return `${target}.evaluate(el => {
      if (!(el instanceof HTMLFormElement)) throw new Error('Expected a form');
      el.requestSubmit();
    });`;
  }
}

function step(a: Step) {
  // A fix can disable a button until its first request completes. Release the
  // order constraint only, keeping both clicks and real request completion checks.
  const resume =
    a.kind === 'click' && a.locator && a.starts.length
      ? `if (await ${locator(a.locator)}.isDisabled()) {
          for (const id of ${quote(a.starts)}) if (!started.has(id)) holds.get(id)?.resolve();
        }`
      : '';
  return [
    ...a.waitsFor.map((id) => `await gates.get(${quote(id)})!.promise;`),
    resume,
    renderAction(a),
    ...a.starts.map((id) => `await expect.poll(() => started.has(${quote(id)})).toBe(true);`),
  ].join('\n');
}

function renderAssertion(node: PlaywrightTestIR['assertion']) {
  switch (node.kind) {
    case 'js-error':
      return {
        setup:
          "const pageErrors: string[] = []; page.on('pageerror', e => pageErrors.push(e.message));",
        check: 'expect(pageErrors).toEqual([]);',
      };
    case 'console-error':
      return {
        setup:
          "const errors: string[] = []; page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });",
        check: 'expect(errors).toEqual([]);',
      };
    case 'http-error': {
      const pattern = /^\/(.+)\/([gimsuy]*)$/.exec(node.urlPattern.trim());
      const match = pattern
        ? `new RegExp(${quote(pattern[1])}, ${quote(pattern[2])}).test(response.url())`
        : `response.url().toLowerCase().includes(${quote(node.urlPattern.toLowerCase())})`;
      return {
        setup: `const statuses: number[] = [];
        page.on('response', response => { if (${match}) statuses.push(response.status()); });`,
        check: `expect(statuses.length).toBeGreaterThan(0);
        for (const status of statuses) {
          expect(status).toBeLessThan(500);
          expect(${quote(node.excluded)}).not.toContain(status);
        }`,
      };
    }
    case 'custom-script':
      return {
        setup: '',
        check: `const matched = await page.evaluate(async source => Boolean(await new Function(source)()), ${quote(node.predicateSource)});
      expect(matched).toBe(false);`,
      };
    case 'dom-state': {
      const subject = locator(node.locator);
      const value = quote(node.value);
      const prefix = `await expect(${subject})${node.negate ? '.not' : ''}`;
      if (node.matcher === 'exists' || node.matcher === 'not-exists')
        return { setup: '', check: prefix + '.toBeAttached();' };
      if (node.matcher === 'attribute-equals' && !node.attribute)
        throw new Error('Missing attribute name');
      const matcher =
        node.matcher === 'contains-text'
          ? `toContainText(${value})`
          : node.matcher === 'equals-text'
            ? `toHaveText(${value})`
            : `toHaveAttribute(${quote(node.attribute)}, ${value})`;
      return {
        setup: '',
        check: `await expect(${subject}).toBeAttached();\n${prefix}.${matcher};`,
      };
    }
  }
}

function comment(value: string) {
  return value.replace(/[\r\n\u2028\u2029]/g, ' ');
}

export async function generatePlaywrightTest(
  bundle: RebugBundle,
  options: GenerateOptions = {},
): Promise<GeneratedTestFile> {
  const ir = buildTestIR(bundle, options);
  const network = renderNetwork(ir);
  const assertion = renderAssertion(ir.assertion);
  const { bundleId, minimization: stats } = bundle.manifest;
  const ratio = stats?.originalActionCount
    ? (100 * (1 - stats.minimizedActionCount / stats.originalActionCount)).toFixed(1)
    : '0';
  const edges = ir.edges.map(
    (e) =>
      `// ${e.required ? 'Required' : 'Inverted'}: ${comment(e.beforeRequestId)} -> ${comment(e.afterRequestId)}`,
  );
  const raw = `// ReBug source: ${comment(bundleId)}${stats ? '.min' : ''}.rebug
  // ${ir.actions.length} actions, ${ratio}% reduction, ${ir.mode} mode
  ${edges.join('\n')}
  import { test, expect } from '@playwright/test';
  ${network.helper}
  test.use({ viewport: ${quote(ir.viewport)}, serviceWorkers: 'block' });
  test(${quote(ir.title)}, async ({page}) => {
    ${ir.cookies.length ? 'await page.context().addCookies(' + quote(ir.cookies) + ');' : ''}
    ${ir.storageScript ? 'await page.addInitScript({ content: ' + quote(ir.storageScript) + ' });' : ''}
    ${assertion.setup}
    ${network.setup}
    await page.goto(${quote(ir.startUrl)});
    ${ir.actions.map(step).join('\n')}
    ${network.settle}
    ${bundle.network.length && !ir.edges.length ? "await page.waitForLoadState('networkidle');" : ''}
    await page.evaluate(() => new Promise<void>(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
    ${assertion.check}
  });`;
  return {
    fileName: bundleId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100) + '.spec.ts',
    code: await format(options.plugins ? await options.plugins.transformCode(raw, bundle) : raw, {
      parser: 'typescript',
      singleQuote: true,
      printWidth: 100,
    }),
  };
}
