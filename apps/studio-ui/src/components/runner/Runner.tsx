import { useEffect, useRef, useState } from 'react';
import type { EngineEvent, RunKind, RunInput, RunSummary } from '@rebug/server';
import type { Client, Detail } from '../../connection';
import { Square, Terminal } from 'lucide-react';
import { Button } from '../ui/button';
import { useI18n, type Messages } from '../../i18n';
import './runner.css';

function formatEvent(e: EngineEvent, t: Messages): string {
  switch (e.type) {
    case 'replay-started':
      return t.runner.replayStarted(e.targetUrl);
    case 'action-start':
      return `[${e.index + 1}/${e.total}] ${e.action.kind} ${e.action.locator?.testId ?? e.action.id}`;
    case 'action-done':
      return t.runner.actionDone(e.actionId, e.strategy);
    case 'action-error':
      return t.runner.actionError(e.error);
    case 'barrier':
      return [
        t.runner.stages[e.event.type],
        e.event.requestId,
        e.event.predecessors?.join(', '),
        e.event.detail,
      ]
        .filter(Boolean)
        .join(' · ');
    case 'replay-finished':
      return e.status + ' · ' + e.reason + ' · ' + e.elapsedMs + ' ms';
    case 'round':
      return t.runner.roundLog(e.round.round, e.round.verdict, e.round.reason);
    case 'progress':
      return t.runner.progressLog(
        e.progress.stage,
        e.progress.probesUsed,
        e.progress.bestActionCount,
      );
    case 'finished':
      return (
        e.summary.error ??
        (e.summary.status === 'cancelled' ? t.runner.runCancelled : t.runner.runFinished)
      );
  }
}

function Screenshots({
  client,
  summary,
  original,
}: {
  client: Client;
  summary: RunSummary;
  original?: string;
}) {
  const { t } = useI18n();
  const [final, setFinal] = useState('');
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    if (summary.artifacts?.final)
      void client
        .screenshot(summary.id)
        .then((result) => {
          if (active) setFinal(result.image);
        })
        .catch(() => {
          if (active) setError(true);
        });
    return () => {
      active = false;
    };
  }, [client, summary]);
  if (!summary.artifacts?.final) return null;
  return (
    <div className="shots">
      <figure>
        <figcaption>{t.runner.originalShot}</figcaption>
        {original ? (
          <img alt={t.runner.originalShot} src={'data:image/png;base64,' + original} />
        ) : (
          <p>{t.runner.noOriginalShot}</p>
        )}
      </figure>
      <figure>
        <figcaption>{t.runner.currentShot}</figcaption>
        {final ? (
          <img alt={t.runner.currentShot} src={'data:image/png;base64,' + final} />
        ) : (
          <p>{error ? t.runner.shotFailed : t.runner.shotLoading}</p>
        )}
      </figure>
    </div>
  );
}

export function useRunOptions(initial?: RunInput) {
  const [mode, setMode] = useState<'mock' | 'live'>(initial?.mode ?? 'mock');
  const [rate, setRate] = useState<RunInput['playbackRate']>(initial?.playbackRate ?? 1);
  const [headed, setHeaded] = useState(initial?.headless === false);
  const [runs, setRuns] = useState(String(initial?.runs ?? 5));
  return { mode, setMode, rate, setRate, headed, setHeaded, runs, setRuns };
}

interface RunnerProps {
  options: ReturnType<typeof useRunOptions>;
  cancelling: boolean;
  kind: RunKind;
  busy: boolean;
  runId?: string;
  events: EngineEvent[];
  client: Client;
  detail: Detail;
  target: string;
  setTarget: (value: string) => void;
  start: (extra: Partial<RunInput>) => void;
  cancel: () => void;
}

export function Runner({
  options,
  cancelling,
  kind,
  busy,
  runId,
  events,
  client,
  detail,
  target,
  setTarget,
  start,
  cancel,
}: RunnerProps) {
  const { t } = useI18n();
  const { mode, setMode, rate, setRate, headed, setHeaded, runs, setRuns } = options;
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [events]);
  const last = events.at(-1);
  const summary = last?.type === 'finished' ? last.summary : undefined;
  const result = summary?.verdict ?? summary?.oracleStatus ?? summary?.status;
  const rounds = events.filter((e) => e.type === 'round');
  return (
    <div className="runner">
      <section className="surface">
        <div className="sectionTitle">
          <h2>{t.runner.kinds[kind]}</h2>
          {result && (
            <strong data-result={result}>
              {result} · {summary?.elapsedMs} ms
            </strong>
          )}
        </div>
        <form
          className="tools padded"
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy)
              start({
                mode,
                headless: kind === 'minimize' || !headed,
                runs: kind === 'verify' ? Number(runs) : undefined,
                playbackRate: kind === 'replay' ? rate : undefined,
              });
          }}
        >
          <label className="target">
            {t.runner.targetUrl}
            <input
              data-testid="run-target"
              type="url"
              placeholder={detail.snapshot.url}
              value={target}
              disabled={busy}
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          <label>
            {t.runner.networkMode}
            <select
              data-testid="run-mode"
              disabled={busy}
              value={mode}
              onChange={(e) => setMode(e.target.value === 'live' ? 'live' : 'mock')}
            >
              <option value="mock">Mock</option>
              <option value="live">Live-Proxy</option>
            </select>
          </label>
          {kind === 'replay' && (
            <label>
              {t.runner.playbackSpeed}
              <select
                data-testid="run-speed"
                disabled={busy}
                value={rate}
                onChange={(e) => setRate(Number(e.target.value) as RunInput['playbackRate'])}
              >
                {[0.5, 1, 2].map((speed) => (
                  <option key={speed} value={speed}>
                    {speed}×
                  </option>
                ))}
              </select>
            </label>
          )}
          {kind === 'verify' && (
            <label>
              {t.runner.verifyRuns}
              <input
                data-testid="run-count"
                required
                type="number"
                min={1}
                step={1}
                value={runs}
                disabled={busy}
                onChange={(e) => setRuns(e.target.value)}
              />
            </label>
          )}
          {kind !== 'minimize' && (
            <label className="headed">
              <input
                type="checkbox"
                checked={headed}
                disabled={busy}
                onChange={(e) => setHeaded(e.target.checked)}
              />
              {t.runner.headedDebug}
            </label>
          )}
          {busy ? (
            <Button
              variant="outline"
              type="button"
              data-testid="run-cancel"
              disabled={!runId || cancelling}
              onClick={cancel}
            >
              <Square />
              {cancelling ? t.runner.cancelling : t.runner.cancel}
            </Button>
          ) : (
            <Button type="submit" data-testid="run-start">
              {t.runner.startButton[kind]}
            </Button>
          )}
        </form>
      </section>
      {rounds.length > 0 && (
        <div className="surface">
          <div className="sectionTitle">
            <h2>{t.runner.roundResults}</h2>
            <span data-testid="verify-passed-summary">
              {t.runner.passedOf(
                rounds.filter((e) => e.round.verdict === 'FIXED').length,
                rounds.length,
              )}
            </span>
          </div>
          {rounds.map(({ round: r }) => (
            <details key={r.round}>
              <summary>
                {t.runner.roundLabel(r.round)} <strong data-result={r.verdict}>{r.verdict}</strong>{' '}
                {r.elapsedMs} ms
              </summary>
              <p>{r.reason}</p>
              {r.newPageErrors.map((e, i) => (
                <p key={i}>{e.message}</p>
              ))}
              {r.newHttp5xx.map((e, i) => (
                <p key={i}>
                  {e.status} {e.url}
                </p>
              ))}
            </details>
          ))}
        </div>
      )}
      <section className="surface">
        <div className="sectionTitle">
          <h2>
            <Terminal size={17} />
            {t.runner.eventLog}
          </h2>
          <span>{busy ? t.runner.running : t.runner.entryCount(events.length)}</span>
        </div>
        <div role="log" ref={log}>
          {events.length
            ? events.slice(-300).map((e, i) => (
                <div
                  key={i}
                  className={e.type}
                  data-barrier={e.type === 'barrier' ? e.event.type : undefined}
                >
                  <time>
                    {'timestampMs' in e
                      ? new Date(e.timestampMs).toLocaleTimeString(t.localeTag, { hour12: false }) +
                        '.' +
                        String(e.timestampMs % 1000).padStart(3, '0')
                      : '—'}
                  </time>
                  {formatEvent(e, t)}
                </div>
              ))
            : t.runner.emptyLog}
        </div>
      </section>
      {summary && (
        <Screenshots
          key={summary.id}
          client={client}
          summary={summary}
          original={detail.screenshots['failure.png']}
        />
      )}
    </div>
  );
}
