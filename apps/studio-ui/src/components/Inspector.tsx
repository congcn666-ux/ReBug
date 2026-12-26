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
  const [tab, setTab] = useState('overview');
  const [kind, setKind] = useState<RunKind>('replay');
  const [target, setTarget] = useState('');
  const [runId, setRunId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [events, setEvents] = useState<EngineEvent[]>([]);

  useRunEvents(
    client,
    runId,
    (event) => {
      setEvents((prev) => [...prev, event]);
      if (event.type === 'finished') {
        setRunId(undefined);
        setBusy(false);
        void refresh().catch(fail);
      }
    },
    () => {
      setBusy(false);
      fail('事件流连接已断开，请检查本地引擎。');
    },
  );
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
            <span>{new Date(detail.manifest.createdAt).toLocaleString('zh-CN')}</span>
          </div>
        </div>
        <div className="tools">
          <Button disabled={busy} onClick={() => configure('replay')}>
            <Play />
            重放
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => configure('minimize')}>
            <Scissors />
            约简
          </Button>
          <Button variant="outline" onClick={() => setTab('code')}>
            <Code2 />
            生成代码
          </Button>
          <Button variant="outline" disabled={busy} onClick={() => configure('verify')}>
            <ShieldCheck />
            修复验证
          </Button>
        </div>
      </div>
      <Tabs.Root value={tab} onValueChange={setTab}>
        <Tabs.List className="tabs" aria-label="复现包详情">
          <Tabs.Trigger value="overview">概览</Tabs.Trigger>
          <Tabs.Trigger value="waterfall">竞态瀑布图</Tabs.Trigger>
          <Tabs.Trigger value="run">运行控制台{busy ? ' •' : ''}</Tabs.Trigger>
          <Tabs.Trigger value="privacy">脱敏审计</Tabs.Trigger>
          <Tabs.Trigger value="code">回归测试</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="overview">
          <Overview detail={detail} />
        </Tabs.Content>
        <Tabs.Content value="waterfall">
          <Waterfall detail={detail} />
        </Tabs.Content>
        <Tabs.Content value="run">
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
