import { ShieldCheck, ShieldAlert } from 'lucide-react';
import type { PrivacyReport } from '@rebug/protocol';

export function Audit({ report }: { report: PrivacyReport }) {
  return (
    <div className="overview">
      <section className="surface">
        <div className="sectionTitle">
          <h2>{report.sanitized ? <ShieldCheck /> : <ShieldAlert />}脱敏报告</h2>
          <strong data-state={report.sanitized ? 'fixed' : 'still-failing'}>
            {report.sanitized ? '已执行脱敏' : '未确认脱敏'}
          </strong>
        </div>
        <p className="oracle">
          共替换 {report.totalReplacements} 处　
          {report.pseudonymized ? '已使用一致化替名' : '未使用一致化替名'}
        </p>
        <div className="tools padded">
          {Object.entries(report.hitsByCategory).map(([category, count]) => (
            <code className="rounded bg-muted px-3 py-1" key={category}>
              {category}　{count}
            </code>
          ))}
        </div>
      </section>
      <section className="surface">
        <div className="sectionTitle">
          <h2>命中字段</h2>
          <span>仅显示路径和规则</span>
        </div>
        {report.hits.length === 0 ? (
          <p className="oracle">录制包中没有命中记录。</p>
        ) : (
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>字段路径</th>
                  <th>类型</th>
                  <th>规则</th>
                  <th>次数</th>
                </tr>
              </thead>
              <tbody>
                {report.hits.map((h, i) => (
                  <tr key={i}>
                    <td>
                      <code>{h.fieldPath}</code>
                    </td>
                    <td>{h.category}</td>
                    <td>{h.ruleName}</td>
                    <td>{h.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
