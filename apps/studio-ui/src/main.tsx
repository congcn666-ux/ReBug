import { createRoot } from 'react-dom/client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FilePlus2, Search, Sun, Moon, RefreshCw, PanelLeft } from 'lucide-react';
import { Button } from './components/ui/button';
import { connect, type Client, type Detail } from './connection';
import type { WorkspaceBundleEntry } from '@rebug/protocol';
import './style.css';
import { Inspector } from './components/Inspector';
import { chooseRecording, watchRecordings } from './desktop';

const labels = { fixed: '已修复', 'still-failing': '仍失败', unverified: '待验证' };

function Workspace({ client }: { client: Client }) {
  const [light, setLight] = useState(localStorage.getItem('theme') === 'light');
  const [items, setItems] = useState<WorkspaceBundleEntry[]>([]);
  const [active, setActive] = useState(client.initialBundleId);
  const [detail, setDetail] = useState<Detail>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [drag, setDrag] = useState(false);
  const [open, setOpen] = useState(window.innerWidth > 760);
  const picker = useRef<HTMLInputElement>(null);
  const fail = useCallback(
    (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    [],
  );
  const refresh = useCallback(
    async (preferred?: string) => {
      const entries = await client.list();
      setItems(entries);
      setActive(
        (old) => entries.find((item) => item.id === (preferred ?? old))?.id ?? entries[0]?.id,
      );
    },
    [client],
  );
  useEffect(() => {
    void refresh().catch(fail);
  }, [refresh, fail]);
  useEffect(() => {
    setDetail(undefined);
    let stale = false;
    if (active)
      void client
        .detail(active)
        .then((data) => {
          if (!stale) setDetail(data);
        })
        .catch(fail);
    return () => {
      stale = true;
    };
  }, [active, client, fail]);
  const importFiles = useCallback(
    async (files: File[]) => {
      setError('');
      let latest: string | undefined;
      try {
        for (const file of files) latest = (await client.importFile(file)).id;
      } catch (e) {
        fail(e);
      }
      if (latest) {
        setQuery('');
        await refresh(latest).catch(fail);
        if (window.innerWidth <= 760) setOpen(false);
      }
    },
    [client, fail, refresh],
  );
  useEffect(() => watchRecordings(importFiles, fail), [importFiles, fail]);
  const choose = () => chooseRecording(() => picker.current?.click(), fail);

  const filtered = items.filter((item) =>
    (item.name + ' ' + item.siteOrigin).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div
      className={'studio ' + (light ? 'light ' : '') + (open ? 'expanded' : '')}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        void importFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <input
        hidden
        ref={picker}
        type="file"
        multiple
        accept=".rebug"
        onChange={(e) => {
          void importFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
      <header>
        <Button size="icon" variant="ghost" aria-label="切换工作区" onClick={() => setOpen(!open)}>
          <PanelLeft />
        </Button>
        <svg width="26" height="26" viewBox="0 0 26 26" fill="none" aria-hidden="true">
          <path
            d="M22 12a9 9 0 1 0-3 8M22 5v7h-7"
            stroke="var(--primary)"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <circle cx="13" cy="13" r="3" fill="var(--warn)" />
        </svg>
        <strong>
          ReBug <span>Studio</span>
        </strong>
        <span className="engine">
          <i />
          本地引擎 · {client.port}
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label="切换主题"
          onClick={() => {
            localStorage.setItem('theme', light ? 'dark' : 'light');
            setLight(!light);
          }}
        >
          {light ? <Moon /> : <Sun />}
        </Button>
      </header>
      {open && (
        <aside>
          <div className="flex items-center justify-between">
            <h2>
              工作区 <span>{items.length}</span>
            </h2>
            <Button
              size="icon"
              variant="ghost"
              aria-label="刷新工作区"
              onClick={() => void refresh().catch(fail)}
            >
              <RefreshCw />
            </Button>
          </div>
          <label className="search">
            <Search size={15} />
            <input
              placeholder="搜索名称或站点"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="entries">
            {filtered.map((item) => (
              <button
                className="entry"
                key={item.id}
                aria-pressed={item.id === active}
                onClick={() => {
                  setActive(item.id);
                  setError('');
                  if (window.innerWidth <= 760) setOpen(false);
                }}
              >
                <b>{item.name}</b>
                <small>{item.siteOrigin}</small>
                <div className="flex items-center justify-between">
                  <span data-state={item.lastVerifyStatus}>
                    {labels[item.lastVerifyStatus ?? 'unverified']}
                  </span>
                  <time>{new Date(item.addedAt).toLocaleDateString('zh-CN')}</time>
                </div>
              </button>
            ))}
            {!filtered.length && <p>{query ? '未找到匹配的复现包' : '导入的复现包会显示在这里'}</p>}
          </div>
          <button className="drop" onClick={choose}>
            <FilePlus2 size={17} />
            导入或拖入 .rebug
          </button>
        </aside>
      )}
      <main>
        {error && (
          <div role="alert">
            {error}
            <Button variant="ghost" size="sm" onClick={() => setError('')}>
              关闭
            </Button>
          </div>
        )}
        {detail ? (
          <Inspector
            key={active}
            id={active!}
            detail={detail}
            client={client}
            refresh={refresh}
            fail={fail}
          />
        ) : (
          <div className="empty">
            <svg width="252" height="114" viewBox="0 0 252 114" fill="none" aria-hidden="true">
              {[16, 71, 126, 181, 236].map((x) => (
                <path key={x} d={'M' + x + ' 3v106'} stroke="var(--line)" strokeDasharray="3 4" />
              ))}
              <path
                d="M16 32H236M71 80H181"
                stroke="var(--muted)"
                strokeWidth="12"
                strokeLinecap="round"
              />
              <path d="M16 32H236" stroke="var(--primary)" strokeWidth="4" strokeLinecap="round" />
              <path
                d="M71 80H181C216 80 201 32 236 32"
                stroke="var(--warn)"
                strokeWidth="3"
                strokeLinecap="round"
              />
              <circle cx="181" cy="80" r="6" fill="var(--warn)" />
              <circle cx="236" cy="32" r="6" fill="var(--primary)" />
            </svg>
            <h1>{active ? '正在加载复现包' : '打开复现包'}</h1>
            <p>拖入 .rebug 文件，查看操作、请求和异常的发生顺序。</p>
            <Button onClick={choose}>
              <FilePlus2 />
              选择文件
            </Button>
          </div>
        )}
      </main>
      {drag && <div className="overlay">松开以导入复现包</div>}
    </div>
  );
}

const root = createRoot(document.getElementById('root')!);
connect()
  .then((client) => root.render(<Workspace client={client} />))
  .catch((error) =>
    root.render(
      <div className="empty" role="alert">
        <h1>工作台暂时无法启动</h1>
        <p>{error instanceof Error ? error.message : String(error)}</p>
        <Button onClick={() => location.reload()}>重新连接</Button>
      </div>,
    ),
  );
