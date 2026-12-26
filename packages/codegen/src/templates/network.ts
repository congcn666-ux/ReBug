import type { PlaywrightTestIR } from '../ir/index.js';

const helper = `
function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}
`;

export function renderNetwork(ir: PlaywrightTestIR) {
  if (!ir.routes.length) return { helper: '', setup: '', settle: '' };
  const gated = ir.edges.length > 0;
  const ids = [...new Set(ir.edges.flatMap((e) => [e.beforeRequestId, e.afterRequestId]))];
  const rules = ir.routes.map((route) => ({
    ...route,
    ...(gated
      ? {
          after: ir.edges
            .filter((e) => e.afterRequestId === route.id)
            .map((e) => e.beforeRequestId),
        }
      : {}),
  }));
  const gates = gated
    ? `
    const gates = new Map(${JSON.stringify(ids)}.map(id => [id, createDeferred()]));
    const holds = new Map(Array.from(gates.keys(), id => [id, createDeferred()] as const));
    const started = new Set<string>();
    const pending = new Map<import('@playwright/test').Request, string>();
    function finish(request: import('@playwright/test').Request) {
      const id = pending.get(request);
      if (id) {
        pending.delete(request);
        holds.get(id)?.resolve();
        gates.get(id)?.resolve();
      }
    }
    page.on('requestfinished', finish);
    page.on('requestfailed', finish);
  `
    : '';
  const wait = gated
    ? `
    if (gates.has(rule.id)) {
      pending.set(request, rule.id);
      started.add(rule.id);
    }
    await Promise.all(rule.after.map(id => holds.get(id)!.promise));
  `
    : '';
  const mock = ir.mode === 'mock';
  const setup = `
    ${gates}
    const rules: Array<{
      id: string; method: string; url: string; body?: string;
      ${gated ? 'after: string[];' : ''}
      ${mock ? 'mock: { status: number; headers: Record<string, string>; body: string };' : ''}
    }> = ${JSON.stringify(rules)};
    await page.route('**/*', async route => {
      const request = route.request();
      const index = rules.findIndex(r => r.method === request.method() && r.url === request.url()
        && (r.body === undefined || r.body === request.postData()));
      if (index < 0) return route.continue();
      const rule = rules.splice(index, 1)[0]!;
      ${wait}
      ${
        mock
          ? 'if (!rule.mock.status) return route.abort(); await route.fulfill(rule.mock);'
          : 'await route.continue();'
      }
    });
  `;
  return {
    helper: gated ? helper : '',
    setup,
    settle: gated ? 'await Promise.all(Array.from(gates.values(), gate => gate.promise));' : '',
  };
}
