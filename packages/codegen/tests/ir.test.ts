import { describe, expect, it } from 'vitest';
import { buildBB01Fixture, buildBB03Fixture } from '../../engine/tests/e2e/bugbench-fixtures.js';
import { buildTestIR, mapLocator, renderNetwork } from '../src/index.js';

const origin = 'https://example.test';
describe('Playwright Test IR', () => {
  it('omits all network code for a local form and restores storage and cookies', () => {
    const bundle = buildBB03Fixture(origin);
    bundle.snapshot.sessionStorage = { tab: 'checkout' };
    bundle.snapshot.cookies = [{ name: 'theme', value: 'dark', domain: 'example.test', path: '/' }];
    const ir = buildTestIR(bundle, { targetBaseUrl: 'http://localhost:3000?mode=fixed' });
    expect(ir.startUrl).toBe('http://localhost:3000/bb03?mode=fixed');
    expect(ir.storageScript).toContain('checkout');
    expect(ir.cookies[0]?.url).toBe('http://localhost:3000/');
    expect(ir.assertion).toEqual({ kind: 'js-error', expected: [] });
    expect(renderNetwork(ir)).toEqual({ helper: '', setup: '', settle: '' });
  });

  it('uses semantic locators in priority order', () => {
    const loc = { tagName: 'input', cssSelector: '#a', xpath: '//input' };
    const candidates = [
      {},
      { placeholder: 'p' },
      { label: 'l' },
      { role: { role: 'textbox' } },
      { testId: 't' },
    ];
    expect(
      candidates.map(
        (_, i) => mapLocator(Object.assign({}, loc, ...candidates.slice(0, i + 1))).method,
      ),
    ).toEqual(['locator', 'getByPlaceholder', 'getByLabel', 'getByRole', 'getByTestId']);
  });

  it('keeps ordinary mocks free of gates and leaves ordinary live traffic alone', () => {
    const bundle = buildBB01Fixture(origin);
    bundle.causalGraph.responseOrderEdges[0]!.isInversion = false;
    const ir = buildTestIR(bundle);
    expect(ir.actions.map((a) => a.kind)).toEqual(['fill', 'fill']);
    expect(ir.assertion).toMatchObject({ matcher: 'contains-text', negate: true });
    expect(renderNetwork(ir).helper).toBe('');
    expect(renderNetwork(ir).setup).toContain('route.fulfill');
    expect(renderNetwork(ir).setup).not.toContain('gates');
    expect(renderNetwork(buildTestIR(bundle, { mode: 'live' })).setup).toBe('');
  });

  it('waits for all required and inverted predecessors and detects cycles', () => {
    const bundle = buildBB01Fixture(origin);
    bundle.network.push({ ...bundle.network[0]!, id: 'third', url: origin + '/other' });
    const edges = bundle.causalGraph.responseOrderEdges;
    edges.push({
      beforeRequestId: 'third',
      afterRequestId: 'req_apple',
      isInversion: false,
      required: true,
      overlapMs: 0,
    });
    const ir = buildTestIR(bundle, { mode: 'live' });
    expect(ir.edges).toHaveLength(2);
    expect(ir.actions[1]?.starts).toEqual(['req_iphone']);
    const code = renderNetwork(ir);
    expect(code.helper).toContain('function createDeferred');
    expect(code.setup).toContain('["req_iphone","third"]');
    expect(code.setup).not.toContain('route.fulfill');
    expect(code.settle).toContain('Promise.all');
    edges.push({ ...edges[0]!, beforeRequestId: 'req_apple', afterRequestId: 'third' });
    expect(() => buildTestIR(bundle)).toThrow(/Cyclic/);
  });
});
