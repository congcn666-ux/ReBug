import {
  AlertTriangle,
  ArrowDownUp,
  MousePointer2,
  ShieldCheck,
  Network,
  Target,
} from 'lucide-react';
import type { Detail } from '../connection';

export function requestLabel(raw: string, base: string) {
  try {
    const url = new URL(raw, base);
    return decodeURI(url.pathname + url.search);
  } catch {
    return raw;
  }
}

export function oracleText(oracle: Detail['oracle']) {
  switch (oracle.kind) {
    case 'dom-state': {
      const target = oracle.locator.testId ?? oracle.locator.cssSelector;
      const verb = {
        'contains-text': '包含文字',
        'equals-text': '文字等于',
        'attribute-equals': '属性 ' + (oracle.attributeName ?? '') + ' 等于',
        exists: '存在',
        'not-exists': '不存在',
      }[oracle.matcher];
      return (
        target + ' ' + verb + (oracle.expectedBadValue ? '「' + oracle.expectedBadValue + '」' : '')
      );
    }
    case 'http-error':
      return oracle.urlPattern + ' 返回 ' + oracle.statusCodes.join(' / ');
    case 'console-error':
      return '控制台错误匹配 ' + oracle.pattern;
    case 'js-error':
      return '脚本异常匹配 ' + oracle.messagePattern;
    case 'custom-script':
      return '自定义断言返回真值';
  }
}

export function Overview({ detail: d }: { detail: Detail }) {
  const edges = d.causalGraph.responseOrderEdges.filter((e) => e.isInversion || e.required);
  const edge = edges.find((e) => e.required) ?? edges[0];
  const pair = edge
    ? [edge.afterRequestId, edge.beforeRequestId].map((id) => d.network.find((n) => n.id === id))
    : [];
  const first = Math.min(...pair.map((r) => r?.startPerfTime ?? 0));
  const duration = Math.max(1, ...pair.map((r) => (r?.endPerfTime ?? 0) - first));
  const metrics = [
    { icon: MousePointer2, title: '用户操作', value: d.actions.length },
    { icon: Network, title: '网络请求', value: d.network.length },
    { icon: ArrowDownUp, title: '竞态关系', value: edges.length },
    { icon: ShieldCheck, title: '脱敏替换', value: d.privacyReport.totalReplacements },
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
            复现条件
          </h2>
          <code>{d.oracle.kind}</code>
        </div>
        <p className="oracle">{oracleText(d.oracle)}</p>
        {edge && pair.every(Boolean) && (
          <div className="race">
            <div className="sectionTitle">
              <h2>
                <ArrowDownUp size={16} />
                {edge.required ? '必要竞态' : '响应倒置'}
              </h2>
              <span>重叠 {Math.round(edge.overlapMs)} ms</span>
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
            操作记录
          </h2>
          <span>{d.actions.length} 步</span>
        </div>
        <div className="tableWrap">
          <table>
            <thead>
              <tr>
                <th>序号</th>
                <th>时间</th>
                <th>动作</th>
                <th>目标元素</th>
                <th>输入值</th>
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
