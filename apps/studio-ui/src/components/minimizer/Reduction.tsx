import { useEffect, useState } from 'react';
import type { EngineEvent } from '@rebug/server';
import type { Client, Detail } from '../../connection';
import { Button } from '../ui/button';
import { useI18n } from '../../i18n';
import './reduction.css';

type Result = Awaited<ReturnType<Client['minimized']>>;
function Steps({ actions, kept }: { actions: Detail['actions']; kept: Set<string> }) {
  return (
    <ol>
      {actions.map((a) => (
        <li key={a.id} data-cut={!kept.has(a.id)}>
          <code>{a.type}</code> {a.locator?.testId ?? a.locator?.cssSelector ?? a.url} {a.value}
        </li>
      ))}
    </ol>
  );
}

export function Reduction({
  client,
  id,
  detail,
  events,
  refresh,
  fail,
}: {
  client: Client;
  id: string;
  detail: Detail;
  events: EngineEvent[];
  refresh: (id?: string) => Promise<void>;
  fail: (e: unknown) => void;
}) {
  const { t } = useI18n();
  const [result, setResult] = useState<Result>();
  const [saving, setSaving] = useState(false);
  const last = events.at(-1);
  const summary =
    last?.type === 'finished' && last.summary.status === 'completed' ? last.summary : undefined;
  useEffect(() => {
    let stale = false;
    setResult(undefined);
    if (summary)
      void client
        .minimized(id)
        .then((data) => {
          if (!stale) setResult(data);
        })
        .catch(fail);
    return () => {
      stale = true;
    };
  }, [summary, client, id, fail]);
  const points = events.filter((e) => e.type === 'progress').map((e) => e.progress);
  const latest = points.at(-1);
  const counts = [detail.actions.length, ...points.map((p) => p.bestActionCount)];
  if (result) counts.push(result.actions.length);
  const coords = counts.map((count, i) =>
    [
      26 + (636 * i) / Math.max(1, counts.length - 1),
      18 + 94 * (1 - count / Math.max(1, counts[0]!)),
    ].join(','),
  );
  const kept = new Set(result?.actions.map((a) => a.id));
  async function promote() {
    setSaving(true);
    try {
      await refresh((await client.promote(id)).id);
    } catch (error) {
      setSaving(false);
      fail(error);
    }
  }
  return (
    <section className="surface reduction">
      <div className="sectionTitle">
        <h2>{t.reduction.title}</h2>
        <span>
          {t.reduction.meta(
            latest?.stage ?? t.reduction.originalPath,
            latest?.round ?? 0,
            summary?.stats?.probesUsed ?? latest?.probesUsed ?? 0,
          )}
        </span>
      </div>
      <div className="curve">
        <div>
          <strong>{t.reduction.stepsTransition(counts[0]!, counts.at(-1)!)}</strong>
          <p>
            {summary
              ? t.reduction.reductionRate(((summary.stats?.reductionRatio ?? 0) * 100).toFixed(1))
              : t.reduction.currentShortest}
          </p>
        </div>
        <svg viewBox="0 0 700 132" role="img" aria-label={t.reduction.curveAria}>
          {[18, 65, 112].map((y) => (
            <path key={y} d={'M26 ' + y + 'H662'} stroke="var(--line)" strokeDasharray="5 4" />
          ))}
          <polyline fill="none" stroke="var(--primary)" strokeWidth={3} points={coords.join(' ')} />
          {coords.map((coord, i) => (
            <circle
              key={i}
              cx={coord.split(',')[0]}
              cy={coord.split(',')[1]}
              r={4}
              fill="var(--primary)"
            />
          ))}
          <text x={2} y={22} fill="var(--sub)">
            {counts[0]}
          </text>
          <text x={2} y={116} fill="var(--sub)">
            0
          </text>
        </svg>
      </div>
      {result && (
        <>
          <div className="compare">
            <div>
              <h3>{t.reduction.originalActions(detail.actions.length)}</h3>
              <Steps actions={detail.actions} kept={kept} />
            </div>
            <div>
              <h3>{t.reduction.minimizedActions(result.actions.length)}</h3>
              <Steps actions={result.actions} kept={kept} />
            </div>
          </div>
          <div className="sectionTitle">
            <span>
              {t.reduction.requiredRaces}{' '}
              {result.edges
                .filter((e) => e.required)
                .map((e) => e.beforeRequestId + ' → ' + e.afterRequestId)
                .join(', ') || t.reduction.none}
            </span>
            <Button data-testid="promote-minimized" disabled={saving} onClick={() => void promote()}>
              {t.reduction.addToWorkspace}
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
