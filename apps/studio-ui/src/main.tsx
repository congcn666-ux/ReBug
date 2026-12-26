import { createRoot } from 'react-dom/client';
import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { FilePlus2, Search, Sun, Moon, RefreshCw, PanelLeft, Settings } from 'lucide-react';
import { Button } from './components/ui/button';
import { connect, type Client, type Detail } from './connection';
import type { WorkspaceBundleEntry } from '@rebug/protocol';
import './style.css';
import { Inspector } from './components/Inspector';
import { ImportReport, useImports } from './components/Imports';
import { SettingsModal } from './components/SettingsModal';
import { chooseRecording, watchRecordings } from './desktop';
import { I18nProvider, getMessages, useI18n } from './i18n';

// Key this boundary by recording so an old detail can never be paired with a new run ID.
function Recording(props: Omit<ComponentProps<typeof Inspector>, 'detail'>) {
  const { id, client } = props;
  const { t } = useI18n();
  const [attempt, setAttempt] = useState(0);
  const [detail, setDetail] = useState<Detail>();
  const [failure, setFailure] = useState<string>();
  useEffect(() => {
    let stale = false;
    void client.detail(id).then(
      (data) => {
        if (!stale) setDetail(data);
      },
      (error: unknown) => {
        if (!stale) setFailure(String(error instanceof Error ? error.message : error));
      },
    );
    return () => {
      stale = true;
    };
  }, [id, client, attempt]);

  if (detail) return <Inspector {...props} detail={detail} />;
  return (
    <div className="empty">
      {failure === undefined ? (
        <h1 role="status">{t.empty.loading}</h1>
      ) : (
        <>
          <h1>{t.empty.recordingFailed}</h1>
          <p role="alert">{failure}</p>
          <Button
            data-testid="retry-detail"
            onClick={() => {
              setFailure(undefined);
              setAttempt((n) => n + 1);
            }}
          >
            <RefreshCw />
            {t.empty.retry}
          </Button>
        </>
      )}
    </div>
  );
}

function Workspace({ client }: { client: Client }) {
  const { t } = useI18n();
  const [light, setLight] = useState(localStorage.getItem('theme') === 'light');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [items, setItems] = useState<WorkspaceBundleEntry[]>([]);
  const [active, setActive] = useState(client.initialBundleId);
  const listRequest = useRef(0);
  const [listError, setListError] = useState<string>();
  const [listing, setListing] = useState(true);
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
      const request = ++listRequest.current;
      setListing(true);
      setListError(undefined);
      try {
        const entries = await client.list();
        if (request !== listRequest.current) return;
        setItems(entries);
        setActive(
          (old) => entries.find((item) => item.id === (preferred ?? old))?.id ?? entries[0]?.id,
        );
      } catch (error) {
        if (request === listRequest.current)
          setListError(error instanceof Error ? error.message : String(error));
      } finally {
        if (request === listRequest.current) setListing(false);
      }
    },
    [client],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const onImported = useCallback(
    async (latest: string) => {
      setError('');
      setQuery('');
      await refresh(latest);
    },
    [refresh],
  );
  const { importFiles, report, dismiss } = useImports(client, onImported);
  const main = useRef<HTMLElement>(null);
  const importing = Boolean(report && report.done < report.total);
  useEffect(() => {
    if (importing || report?.done) {
      main.current?.scrollTo(0, 0);
      if (window.innerWidth <= 760) setOpen(false);
    }
  }, [importing, report?.total]);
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
        <Button
          size="icon"
          variant="ghost"
          aria-label={t.header.toggleWorkspace}
          data-testid="toggle-workspace"
          onClick={() => setOpen(!open)}
        >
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
          {t.header.localEngine} · {client.port}
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t.header.toggleTheme}
          data-testid="toggle-theme"
          onClick={() => {
            localStorage.setItem('theme', light ? 'dark' : 'light');
            setLight(!light);
          }}
        >
          {light ? <Moon /> : <Sun />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t.header.openSettings}
          data-testid="open-settings"
          onClick={() => setSettingsOpen(true)}
        >
          <Settings />
        </Button>
      </header>
      {open && (
        <aside>
          <div className="flex items-center justify-between">
            <h2>
              {t.sidebar.workspace} <span>{items.length}</span>
            </h2>
            <Button
              size="icon"
              variant="ghost"
              aria-label={t.sidebar.refreshWorkspace}
              data-testid="refresh-workspace"
              onClick={() => void refresh()}
            >
              <RefreshCw />
            </Button>
          </div>
          <label className="search">
            <Search size={15} />
            <input
              data-testid="workspace-search"
              placeholder={t.sidebar.searchPlaceholder}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="entries" aria-busy={listing}>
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
                    {t.verifyLabels[item.lastVerifyStatus ?? 'unverified']}
                  </span>
                  <time>{new Date(item.addedAt).toLocaleDateString(t.localeTag)}</time>
                </div>
              </button>
            ))}
            {!filtered.length && !listing && listError === undefined && (
              <p data-testid="workspace-empty">
                {query ? t.sidebar.noMatches : t.sidebar.emptyHint}
              </p>
            )}
          </div>
          <button className="drop" data-testid="import-bundle" onClick={choose}>
            <FilePlus2 size={17} />
            {t.sidebar.importDrop}
          </button>
        </aside>
      )}
      <main ref={main}>
        <ImportReport report={report} dismiss={dismiss} />
        {listError !== undefined && (
          <div role="alert">
            <span>
              {t.empty.listFailed} {listError}
            </span>
            <Button
              variant="outline"
              size="sm"
              data-testid="retry-list"
              onClick={() => void refresh()}
            >
              <RefreshCw />
              {t.empty.retry}
            </Button>
          </div>
        )}
        {error && (
          <div role="alert">
            {error}
            <Button variant="ghost" size="sm" onClick={() => setError('')}>
              {t.empty.close}
            </Button>
          </div>
        )}
        {active ? (
          <Recording key={active} id={active} client={client} refresh={refresh} fail={fail} />
        ) : listing ? (
          <div className="empty" role="status">
            {t.empty.loadingList}
          </div>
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
            <h1>{t.empty.open}</h1>
            <p>{t.empty.hint}</p>
            <Button data-testid="choose-file" onClick={choose}>
              <FilePlus2 />
              {t.empty.chooseFile}
            </Button>
          </div>
        )}
      </main>
      {drag && <div className="overlay">{t.empty.dropOverlay}</div>}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        light={light}
        setLight={setLight}
        port={client.port}
      />
    </div>
  );
}

const root = createRoot(document.getElementById('root')!);
connect()
  .then((client) =>
    root.render(
      <I18nProvider>
        <Workspace client={client} />
      </I18nProvider>,
    ),
  )
  .catch((error) => {
    const t = getMessages();
    root.render(
      <div className="empty" role="alert">
        <h1>{t.empty.startupFailed}</h1>
        <p>{error instanceof Error ? error.message : String(error)}</p>
        <Button onClick={() => location.reload()}>{t.empty.reconnect}</Button>
      </div>,
    );
  });
