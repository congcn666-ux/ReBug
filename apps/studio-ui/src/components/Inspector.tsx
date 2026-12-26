import * as Tabs from '@radix-ui/react-tabs';
import { useState } from 'react';
import { Play, Scissors, Code2, ShieldCheck, Globe } from 'lucide-react';
import type { EngineEvent, RunKind, RunInput } from '@rebug/server';
import { type Client, type Detail, useRunEvents } from '../connection';
import { Overview } from './Overview';
import { Waterfall } from './waterfall/Waterfall';
import { Button } from './ui/button';
import './inspector.css';
import { CodePanel } from './codegen/CodePanel';
import { Audit } from './privacy/Audit';
import { Runner } from './runner/Runner';
import { Reduction } from './minimizer/Reduction';
import { useI18n } from '../i18n';

export function Inspector({
  id,
  detail,
  client,
  refresh,
  fail,
}: {
  id: string;
  detail: Detail;
  client: Client;
  refresh: (id?: string) => Promise<void>;
  fail: (error: unknown) => void;
}) {
  const { t } = useI18n();
  const [tab, setTab] = useState('overview');
  const [kind, setKind] = useState<RunKind>('replay');
  const [target, setTarget] = useState('');
  const [runId, setRunId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<EngineEvent[]>([]);

  const stream = useRunEvents(client, runId, (event) => {
    setEvents((prev) => [...prev, event]);
    if (event.type === 'finished') {
      setRunId(undefined);
      setBusy(false);
      void refresh().catch(fail);
    }
  });
  const options = { bundleId: id, target: target.trim() || undefined };
  async function start(extra: Partial<RunInput>) {
    setEvents([]);
    setBusy(true);
    try {
      setRunId((await client.start(kind, { ...options, ...extra })).runId);
    } catch (error) {
      setBusy(false);
      fail(error);
    }
  }
  function configure(next: RunKind) {
    if (kind !== next) setEvents([]);
    setKind(next);
    setTab('run');
  }
  return (
    <div className="inspect">
      <div className="titleRow">
        <div>
          <h1>{detail.manifest.title ?? detail.manifest.bundleId}</h1>
          <div className="subtitle">
            <Globe size={14} />
            {detail.manifest.siteOrigin}
            <span>{new Date(detail.manifest.createdAt).toLocaleString(t.localeTag)}</span>
          </div>
        </div>
        <div className="tools">
          <Button data-testid="action-replay" disabled={busy} onClick={() => configure('replay')}>
            <Play />
            {t.inspector.replay}
          </Button>
          <Button
            variant="outline"
            data-testid="action-minimize"
            disabled={busy}
            onClick={() => configure('minimize')}
          >
            <Scissors />
            {t.inspector.minimize}
          </Button>
          <Button variant="outline" data-testid="action-codegen" onClick={() => setTab('code')}>
            <Code2 />
            {t.inspector.generateCode}
          </Button>
          <Button
            variant="outline"
            data-testid="action-verify"
            disabled={busy}
            onClick={() => configure('verify')}
          >
            <ShieldCheck />
            {t.inspector.verifyFix}
          </Button>
        </div>
      </div>
      <Tabs.Root value={tab} onValueChange={setTab}>
        <Tabs.List className="tabs" aria-label={t.inspector.detailsAria}>
          <Tabs.Trigger value="overview" data-testid="tab-overview">
            {t.inspector.tabs.overview}
          </Tabs.Trigger>
          <Tabs.Trigger value="waterfall" data-testid="tab-waterfall">
            {t.inspector.tabs.waterfall}
          </Tabs.Trigger>
          <Tabs.Trigger value="run" data-testid="tab-run">
            {t.inspector.tabs.run}
            {busy ? ' •' : ''}
          </Tabs.Trigger>
          <Tabs.Trigger value="privacy" data-testid="tab-privacy">
            {t.inspector.tabs.privacy}
          </Tabs.Trigger>
          <Tabs.Trigger value="code" data-testid="tab-code">
            {t.inspector.tabs.code}
          </Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="overview">
          <Overview detail={detail} />
        </Tabs.Content>
        <Tabs.Content value="waterfall">
          <Waterfall detail={detail} />
        </Tabs.Content>
        <Tabs.Content value="run">
          {stream.status === 'reconnecting' && <p role="status">{t.inspector.reconnecting}</p>}
          {stream.status === 'disconnected' && (
            <div role="alert">
              {t.inspector.streamDisconnected}
              <Button variant="outline" data-testid="retry-stream" onClick={stream.reconnect}>
                {t.empty.reconnect}
              </Button>
            </div>
          )}
          {stream.incomplete && events.length > 0 && (
            <p role="status" data-testid="partial-log">
              {t.inspector.partialLog}
            </p>
          )}
          {kind === 'minimize' && (
            <Reduction
              client={client}
              id={id}
              detail={detail}
              events={events}
              refresh={refresh}
              fail={fail}
            />
          )}
          <Runner
            client={client}
            detail={detail}
            busy={busy}
            kind={kind}
            runId={runId}
            target={target}
            setTarget={setTarget}
            events={events}
            start={start}
            cancel={() => runId && void client.cancel(runId).catch(fail)}
          />
        </Tabs.Content>
        <Tabs.Content value="privacy">
          <Audit report={detail.privacyReport} />
        </Tabs.Content>
        <Tabs.Content value="code">
          <CodePanel id={id} client={client} target={target} fail={fail} />
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
