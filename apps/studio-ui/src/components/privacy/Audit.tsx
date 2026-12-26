import { ShieldCheck, ShieldAlert } from 'lucide-react';
import type { PrivacyReport } from '@rebug/protocol';
import { useI18n } from '../../i18n';

export function Audit({ report }: { report: PrivacyReport }) {
  const { t } = useI18n();
  return (
    <div className="overview">
      <section className="surface">
        <div className="sectionTitle">
          <h2>
            {report.sanitized ? <ShieldCheck /> : <ShieldAlert />}
            {t.audit.title}
          </h2>
          <strong
            data-testid="audit-status"
            data-state={report.sanitized ? 'fixed' : 'still-failing'}
          >
            {report.sanitized ? t.audit.sanitized : t.audit.unverified}
          </strong>
        </div>
        <p className="oracle">{t.audit.summary(report.totalReplacements, report.pseudonymized)}</p>
        <div className="tools padded">
          {Object.entries(report.hitsByCategory).map(([category, count]) => (
            <code className="rounded bg-muted px-3 py-1" key={category}>
              {category} {count}
            </code>
          ))}
        </div>
      </section>
      <section className="surface">
        <div className="sectionTitle">
          <h2>{t.audit.matchedFields}</h2>
          <span>{t.audit.pathsOnlyHint}</span>
        </div>
        {report.hits.length === 0 ? (
          <p className="oracle">{t.audit.noHits}</p>
        ) : (
          <div className="tableWrap">
            <table>
              <thead>
                <tr>
                  <th>{t.audit.columns.path}</th>
                  <th>{t.audit.columns.category}</th>
                  <th>{t.audit.columns.rule}</th>
                  <th>{t.audit.columns.count}</th>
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
