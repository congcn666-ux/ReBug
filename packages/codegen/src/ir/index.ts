import {
  type PluginHost,
  buildInitSandboxScript,
  normalizeActions,
  remapCausalGraphForNormalizedActions,
  rewriteCookiesForTarget,
  rewriteUrlOrigin,
  type NormalizedAction,
} from '@rebug/engine';
import type { BugOracle, LocatorBundle, RebugBundle, ResponseOrderEdge } from '@rebug/protocol';

export interface GenerateOptions {
  plugins?: PluginHost;
  mode?: 'mock' | 'live';
  targetBaseUrl?: string;
  title?: string;
}

export function mapLocator(loc: LocatorBundle) {
  if (loc.testId) return { method: 'getByTestId', value: loc.testId } as const;
  if (loc.role) return { method: 'getByRole', value: loc.role.role, name: loc.role.name } as const;
  if (loc.label) return { method: 'getByLabel', value: loc.label } as const;
  if (loc.placeholder) return { method: 'getByPlaceholder', value: loc.placeholder } as const;
  return { method: 'locator', value: loc.cssSelector } as const;
}
type LocatorIR = ReturnType<typeof mapLocator>;
type ActionIR = Pick<
  NormalizedAction,
  'kind' | 'id' | 'value' | 'modifiers' | 'scrollPos' | 'url'
> & {
  locator?: LocatorIR;
  starts: string[];
  waitsFor: string[];
};
type AssertionIR =
  | {
      kind: 'dom-state';
      locator: LocatorIR;
      matcher: Extract<BugOracle, { kind: 'dom-state' }>['matcher'];
      value: string;
      attribute?: string;
      negate: boolean;
    }
  | { kind: 'js-error' | 'console-error'; expected: [] }
  | { kind: 'http-error'; urlPattern: string; excluded: number[] }
  | { kind: 'custom-script'; predicateSource: string; expected: false };

function invert(oracle: BugOracle): AssertionIR {
  switch (oracle.kind) {
    case 'dom-state':
      return {
        kind: oracle.kind,
        locator: mapLocator(oracle.locator),
        matcher: oracle.matcher,
        value: oracle.expectedBadValue,
        attribute: oracle.attributeName,
        negate: oracle.matcher !== 'not-exists',
      };
    case 'js-error':
    case 'console-error':
      return { kind: oracle.kind, expected: [] };
    case 'http-error':
      return { kind: oracle.kind, urlPattern: oracle.urlPattern, excluded: oracle.statusCodes };
    case 'custom-script':
      return { ...oracle, expected: false };
  }
}

export interface PlaywrightTestIR {
  title: string;
  startUrl: string;
  viewport: RebugBundle['snapshot']['viewport'];
  cookies: ReturnType<typeof rewriteCookiesForTarget>;
  storageScript?: string;
  mode: 'mock' | 'live';
  routes: Array<{
    id: string;
    method: string;
    url: string;
    body?: string;
    mock?: { status: number; headers: Record<string, string>; body: string };
  }>;
  edges: ResponseOrderEdge[];
  actions: ActionIR[];
  assertion: AssertionIR;
}

function checkEdges(edges: ResponseOrderEdge[], ids: Set<string>) {
  const deps = new Map<string, string[]>();
  for (const { beforeRequestId: before, afterRequestId: after } of edges) {
    if (!ids.has(before) || !ids.has(after)) throw new Error('Missing barrier request');
    deps.set(after, [...(deps.get(after) ?? []), before]);
  }
  const visiting = new Set<string>();
  function visit(id: string) {
    if (visiting.has(id)) throw new Error('Cyclic response barrier');
    visiting.add(id);
    for (const parent of deps.get(id) ?? []) visit(parent);
    visiting.delete(id);
    deps.delete(id);
  }
  for (const id of deps.keys()) visit(id);
}

export function buildTestIR(bundle: RebugBundle, options: GenerateOptions = {}): PlaywrightTestIR {
  const { snapshot, manifest, network } = bundle;
  const { targetBaseUrl, mode = 'mock' } = options;
  const startUrl = rewriteUrlOrigin(snapshot.url, targetBaseUrl);
  const normalized = normalizeActions(bundle.actions, network);
  const graph = remapCausalGraphForNormalizedActions(bundle.causalGraph, normalized);
  const edges = graph.responseOrderEdges.filter((e) => e.required || e.isInversion);
  const gated = new Set(edges.flatMap((e) => [e.beforeRequestId, e.afterRequestId]));
  const ids = new Set(network.map((r) => r.id));
  if (ids.size !== network.length) throw new Error('Duplicate request ID');
  checkEdges(edges, ids);
  const routes = network
    .slice()
    .sort((a, b) => a.startSeq - b.startSeq)
    .filter((r) => mode === 'mock' || gated.has(r.id))
    .map((r) => {
      const url = new URL(r.url, snapshot.url);
      if (url.origin === new URL(snapshot.url).origin) {
        url.protocol = new URL(startUrl).protocol;
        url.host = new URL(startUrl).host;
      }
      url.hash = '';
      return {
        id: r.id,
        method: r.method.toUpperCase(),
        url: url.href,
        body: r.requestBody,
        mock:
          mode === 'mock'
            ? {
                status: r.responseStatus ?? 200,
                headers: Object.fromEntries(
                  Object.entries(r.responseHeaders ?? {}).filter(
                    ([name]) =>
                      !/^(content-length|content-encoding|transfer-encoding)$/i.test(name),
                  ),
                ),
                body: r.responseBody ?? '',
              }
            : undefined,
      };
    });
  const hasStorage =
    Object.keys(snapshot.localStorage).length || Object.keys(snapshot.sessionStorage).length;
  return {
    title: options.title ?? manifest.title ?? manifest.bundleId,
    startUrl,
    viewport: snapshot.viewport,
    mode,
    routes,
    edges,
    cookies: rewriteCookiesForTarget(snapshot.cookies, snapshot.url, targetBaseUrl),
    storageScript: hasStorage
      ? buildInitSandboxScript(snapshot, new URL(startUrl).origin)
      : undefined,
    actions: normalized.map((a) => ({
      id: a.id,
      kind: a.kind,
      value: a.value,
      modifiers: a.modifiers,
      scrollPos: a.scrollPos,
      url: rewriteUrlOrigin(a.url, targetBaseUrl),
      locator: a.locator && mapLocator(a.locator),
      starts: graph.actionTriggers
        .filter((t) => t.actionId === a.id && gated.has(t.requestId))
        .map((t) => t.requestId),
      waitsFor: graph.responseBeforeAction
        .filter((t) => t.actionId === a.id && gated.has(t.requestId))
        .map((t) => t.requestId),
    })),
    assertion: invert(bundle.oracle),
  };
}
