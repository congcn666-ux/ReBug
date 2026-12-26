import {
  AlertTriangle,
  ArrowDownUp,
  MousePointer2,
  ShieldCheck,
  Network,
  Target,
} from 'lucide-react';
import type { Detail } from '../connection';
import { useI18n, type Messages } from '../i18n';

export function requestLabel(raw: string, base: string) {
  try {
    const url = new URL(raw, base);
    return decodeURI(url.pathname + url.search);
  } catch {
    return raw;
  }
}

export function oracleText(oracle: Detail['oracle'], t: Messages, isZh: boolean) {
  switch (oracle.kind) {
    case 'dom-state': {
      const target = oracle.locator.testId ?? oracle.locator.cssSelector;
      const verb = {
        'contains-text': t.overview.oracle.containsText,
        'equals-text': t.overview.oracle.equalsText,
        'attribute-equals': t.overview.oracle.attributeEquals(oracle.attributeName ?? ''),
        exists: t.overview.oracle.exists,
        'not-exists': t.overview.oracle.notExists,
      }[oracle.matcher];
      const quoted = oracle.expectedBadValue
        ? isZh
          ? `「${oracle.expectedBadValue}」`
          : ` "${oracle.expectedBadValue}"`
        : '';
      return target + ' ' + verb + quoted;
    }
    case 'http-error':
      return t.overview.oracle.httpError(oracle.urlPattern, oracle.statusCodes.join(' / '));
    case 'console-error':
      return t.overview.oracle.consoleError(oracle.pattern);
    case 'js-error':
      return t.overview.oracle.jsError(oracle.messagePattern);
    case 'custom-script':
      return t.overview.oracle.customScript;
  }
}

export function Overview({ detail: d }: { detail: Detail }) {
  const { t, locale } = useI18n();
  const edges = d.causalGraph.responseOrderEdges.filter((e) => e.isInversion || e.required);
  const edge = edges.find((e) => e.required) ?? edges[0];
  const pair = edge
    ? [edge.afterRequestId, edge.beforeRequestId].map((id) => d.network.find((n) => n.id === id))
    : [];
  const first = Math.min(...pair.map((r) => r?.startPerfTime ?? 0));
  const duration = Math.max(1, ...pair.map((r) => (r?.endPerfTime ?? 0) - first));
  const metrics = [
    { icon: MousePointer2, title: t.overview.actions, value: d.actions.length },
    { icon: Network, title: t.overview.network, value: d.network.length },
    { icon: ArrowDownUp, title: t.overview.races, value: edges.length },
    { icon: ShieldCheck, title: t.overview.redactions, value: d.privacyReport.totalReplacements },
  ];
  return (
    <div className="overview">
      <section className="metrics">
        {metrics.map(({ icon: Icon, title, value }) => (
          <div key={title}>
            <span>
              <Icon size={16} />
              {title}
            </span>
            <b>{value}</b>
          </div>
        ))}
      </section>
      <section className="surface">
        <div className="sectionTitle">
          <h2>
            <Target size={17} />
            {t.overview.bugOracle}
          </h2>
          <code>{d.oracle.kind}</code>
        </div>
        <p className="oracle">{oracleText(d.oracle, t, locale === 'zh-CN')}</p>
        {edge && pair.every(Boolean) && (
          <div className="race">
            <div className="sectionTitle">
              <h2 data-testid="race-badge">
                <ArrowDownUp size={16} />
                {edge.required ? t.overview.requiredRace : t.overview.responseInversion}
              </h2>
              <span>{t.overview.overlapMs(Math.round(edge.overlapMs))}</span>
            </div>
            {pair.map(
              (r, i) =>
                r && (
                  <div className="request" key={r.id}>
                    <code title={r.url}>
                      {r.method} {requestLabel(r.url, d.snapshot.url)}
                    </code>
                    <div className="scale">
                      <div
                        style={{
                          left: ((r.startPerfTime - first) * 100) / duration + '%',
                          width:
                            Math.max(0.5, ((r.endPerfTime - r.startPerfTime) * 100) / duration) +
                            '%',
                          background: i ? 'var(--primary)' : 'var(--warn)',
                        }}
                      />
                    </div>
                    <code>{Math.round(r.durationMs)} ms</code>
                  </div>
                ),
            )}
          </div>
        )}
        {d.diagnostics.slice(0, 3).map((diag) => (
          <p className="diagnostic" key={diag.id}>
            <AlertTriangle size={15} />
            {diag.message}
          </p>
        ))}
      </section>
      <section className="surface">
        <div className="sectionTitle">
          <h2>
            <MousePointer2 size={16} />
            {t.overview.actionLog}
          </h2>
          <span>{t.overview.stepCount(d.actions.length)}</span>
        </div>
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th>{t.overview.columns.index}</th>
                <th>{t.overview.columns.time}</th>
                <th>{t.overview.columns.action}</th>
                <th>{t.overview.columns.target}</th>
                <th>{t.overview.columns.value}</th>
              </tr>
            </thead>
            <tbody>
              {d.actions.map((a, i) => (
                <tr key={a.id}>
                  <td>{i + 1}</td>
                  <td>{Math.round(a.perfTime)} ms</td>
                  <td>
                    <code>{a.type}</code>
                  </td>
                  <td>
                    {a.locator?.testId ?? a.locator?.label ?? a.locator?.cssSelector ?? a.url}
                  </td>
                  <td>{a.value ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
