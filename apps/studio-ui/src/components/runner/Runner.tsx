import { useEffect, useRef, useState } from 'react';
import type { EngineEvent, RunKind, RunInput, RunSummary } from '@rebug/server';
import type { Client, Detail } from '../../connection';
import { Square, Terminal } from 'lucide-react';
import { Button } from '../ui/button';
import './runner.css';

const names = { replay: '重放', minimize: '约简', verify: '修复验证' };
const stages = {
  'request-in-flight': '请求发出',
  'request-waiting-predecessors': '等待前置响应',
  'request-fulfilled': '放行响应',
  'request-aborted': '已取消请求',
  'deadlock-guard-triggered': '等待超时',
};

function formatEvent(e: EngineEvent): string {
  switch (e.type) {
    case 'replay-started':
      return '开始重放 · ' + e.targetUrl;
    case 'action-start':
      return `[${e.index + 1}/${e.total}] ${e.action.kind} ${e.action.locator?.testId ?? e.action.id}`;
    case 'action-done':
      return '操作完成 · ' + e.actionId + ' ' + (e.strategy ?? '');
    case 'action-error':
      return '操作中断 · ' + e.error;
    case 'barrier':
      return [
        stages[e.event.type],
        e.event.requestId,
        e.event.predecessors?.join(', '),
        e.event.detail,
      ]
        .filter(Boolean)
        .join(' · ');
    case 'replay-finished':
      return e.status + ' · ' + e.reason + ' · ' + e.elapsedMs + ' ms';
    case 'round':
      return '第 ' + e.round.round + ' 轮 · ' + e.round.verdict + ' · ' + e.round.reason;
    case 'progress':
      return (
        e.progress.stage +
        ' · ' +
        e.progress.probesUsed +
        ' 次探测 · 保留 ' +
        e.progress.bestActionCount +
        ' 步'
      );
    case 'finished':
      return e.summary.error ?? (e.summary.status === 'cancelled' ? '运行已取消' : '运行结束');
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
        <figcaption>原始失败截图</figcaption>
        {original ? (
          <img alt="原始失败截图" src={'data:image/png;base64,' + original} />
        ) : (
          <p>原包未附截图</p>
        )}
      </figure>
      <figure>
        <figcaption>本次运行截图</figcaption>
        {final ? (
          <img alt="本次运行截图" src={'data:image/png;base64,' + final} />
        ) : (
          <p>{error ? '截图读取失败' : '正在读取截图'}</p>
        )}
      </figure>
    </div>
  );
}

interface RunnerProps {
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
  const [mode, setMode] = useState<'mock' | 'live'>('mock');
  const [rate, setRate] = useState<RunInput['playbackRate']>(1);
  const [headed, setHeaded] = useState(false);
  const [runs, setRuns] = useState('5');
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
          <h2>{names[kind]}</h2>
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
                headless: !headed,
                runs: kind === 'verify' ? Number(runs) : undefined,
                playbackRate: kind === 'replay' ? rate : undefined,
              });
          }}
        >
          <label className="target">
            目标地址
            <input
              type="url"
              placeholder={detail.snapshot.url}
              value={target}
              disabled={busy}
              onChange={(e) => setTarget(e.target.value)}
            />
          </label>
          <label>
            网络模式
            <select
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
              重放速度
              <select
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
              验证轮次
              <input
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
              有头调试
            </label>
          )}
          {busy ? (
            <Button variant="outline" type="button" disabled={!runId} onClick={cancel}>
              <Square />
              取消
            </Button>
          ) : (
            <Button type="submit">开始{names[kind]}</Button>
          )}
        </form>
      </section>
      {rounds.length > 0 && (
        <div className="surface">
          <div className="sectionTitle">
            <h2>逐轮结果</h2>
            <span>
              通过 {rounds.filter((e) => e.round.verdict === 'FIXED').length} / {rounds.length}
            </span>
          </div>
          {rounds.map(({ round: r }) => (
            <details key={r.round}>
              <summary>
                第 {r.round} 轮　<strong data-result={r.verdict}>{r.verdict}</strong>　{r.elapsedMs}{' '}
                ms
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
            事件日志
          </h2>
          <span>{busy ? '运行中' : events.length + ' 条记录'}</span>
        </div>
        <div role="log" ref={log}>
          {events.length
            ? events.slice(-300).map((e, i) => (
                <div key={i} className={e.type}>
                  <time>
                    {'timestampMs' in e
                      ? new Date(e.timestampMs).toLocaleTimeString('zh-CN', { hour12: false }) +
                        '.' +
                        String(e.timestampMs % 1000).padStart(3, '0')
                      : '—'}
                  </time>
                  {formatEvent(e)}
                </div>
              ))
            : '启动后在此查看操作、网络屏障和断言结果。'}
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
