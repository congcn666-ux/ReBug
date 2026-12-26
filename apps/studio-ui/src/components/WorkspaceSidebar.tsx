import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FilePlus2, ListFilter, Search, RefreshCw, X } from 'lucide-react';
import type { WorkspaceBundleEntry } from '@rebug/protocol';
import { useI18n } from '../i18n';
import { Button } from './ui/button';
import type { WorkspaceRuns } from '../runs';

export const narrowScreen = window.matchMedia('(max-width: 760px)');

type Filter = NonNullable<WorkspaceBundleEntry['lastVerifyStatus']> | 'all';
export const emptySearch = { query: '', filter: 'all' as Filter };

interface SidebarProps {
  sessions: WorkspaceRuns['sessions'];
  open: boolean;
  setOpen: (open: boolean) => void;
  items: WorkspaceBundleEntry[];
  active?: string;
  select: (id: string) => void;
  search: typeof emptySearch;
  changeSearch: (next: typeof emptySearch) => void;
  choose: () => void;
  refresh: () => void;
  listing: boolean;
  failed: boolean;
}

export function WorkspaceSidebar({
  sessions,
  open,
  setOpen,
  items,
  active,
  select,
  search,
  changeSearch,
  choose,
  refresh,
  listing,
  failed,
}: SidebarProps) {
  const { t } = useI18n();
  const [narrow, setNarrow] = useState(narrowScreen.matches);
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const focusRequested = useRef(false);
  const previousFocus = useRef<HTMLElement | null>(null);
  const { query, filter } = search;
  const term = query.trim().toLowerCase();
  const filtering = Boolean(term || filter !== 'all');
  const filtered = items.filter(
    (item) =>
      (filter === 'all' || (item.lastVerifyStatus ?? 'unverified') === filter) &&
      (item.name + ' ' + item.siteOrigin).toLowerCase().includes(term),
  );

  useEffect(() => {
    function resize() {
      setNarrow(narrowScreen.matches);
      setOpen(!narrowScreen.matches);
    }
    function shortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        !(event.ctrlKey || event.metaKey) ||
        event.key.toLowerCase() !== 'k'
      )
        return;
      const modal = document.querySelector('dialog[open]');
      if (modal && modal !== dialog.current) return;
      event.preventDefault();
      if (input.current) {
        input.current.focus();
        input.current.select();
      } else {
        focusRequested.current = true;
        setOpen(true);
      }
    }
    narrowScreen.addEventListener('change', resize);
    window.addEventListener('keydown', shortcut);
    return () => {
      narrowScreen.removeEventListener('change', resize);
      window.removeEventListener('keydown', shortcut);
    };
  }, [setOpen]);

  useLayoutEffect(() => {
    if (!open) {
      previousFocus.current?.focus({ preventScroll: true });
      previousFocus.current = null;
      return;
    }
    const el = dialog.current;
    if (el && document.activeElement instanceof HTMLElement) {
      previousFocus.current = document.activeElement;
    }
    el?.showModal();
    if (focusRequested.current) {
      input.current?.focus();
      input.current?.select();
      focusRequested.current = false;
    }
    return () => {
      if (el?.open) el.close();
    };
  }, [open, narrow]);

  if (!open) return null;
  function pick(id: string) {
    select(id);
    if (narrow) setOpen(false);
  }
  const content = (
    <aside id="workspace" aria-label={t.sidebar.workspace}>
      <div className="flex items-center gap-1">
        <h2 className="mr-auto">
          {t.sidebar.workspace}
          <span role="status">
            {filtering ? filtered.length + ' / ' : ''}
            {items.length}
          </span>
        </h2>
        <Button
          size="icon"
          variant="ghost"
          aria-label={t.sidebar.refreshWorkspace}
          data-testid="refresh-workspace"
          onClick={refresh}
        >
          <RefreshCw />
        </Button>
        {narrow && (
          <Button
            size="icon"
            variant="ghost"
            aria-label={t.empty.close}
            onClick={() => setOpen(false)}
          >
            <X />
          </Button>
        )}
      </div>
      <label className="search">
        <Search size={15} aria-hidden />
        <input
          ref={input}
          data-testid="workspace-search"
          aria-label={t.sidebar.searchPlaceholder}
          placeholder={t.sidebar.searchPlaceholder}
          aria-keyshortcuts="Control+k Meta+k"
          value={query}
          onChange={(e) => changeSearch({ ...search, query: e.target.value })}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter' && filtered[0]) {
              // Restoring focus must not activate the opener with this same Enter key.
              e.preventDefault();
              pick(filtered[0].id);
            }
            if (e.key === 'Escape' && (query || filtering)) {
              e.preventDefault();
              changeSearch(emptySearch);
            }
          }}
        />
        {!query && <kbd>{/Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'}</kbd>}
      </label>
      <div className="filterRow">
        <ListFilter size={15} aria-hidden />
        <select
          aria-label={t.sidebar.filter}
          data-testid="workspace-filter"
          value={filter}
          onChange={(e) => changeSearch({ ...search, filter: e.target.value as Filter })}
        >
          <option value="all">{t.sidebar.all}</option>
          {Object.entries(t.verifyLabels).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        {(query || filtering) && (
          <Button
            size="sm"
            variant="ghost"
            data-testid="clear-filters"
            onClick={() => {
              changeSearch(emptySearch);
              input.current?.focus();
            }}
          >
            {t.sidebar.clear}
          </Button>
        )}
      </div>
      <div className="entries" aria-busy={listing}>
        {filtered.map((item) => (
          <button
            className="entry"
            key={item.id}
            aria-pressed={item.id === active}
            onClick={() => pick(item.id)}
          >
            <b>{item.name}</b>
            {sessions.get(item.id)?.snapshot().busy && (
              <span className="runningBadge" data-testid="running-badge">
                {t.runner.running}
              </span>
            )}
            <small>{item.siteOrigin}</small>
            <div className="flex items-center justify-between">
              <span data-state={item.lastVerifyStatus}>
                {t.verifyLabels[item.lastVerifyStatus ?? 'unverified']}
              </span>
              <time dateTime={item.addedAt}>
                {new Date(item.addedAt).toLocaleDateString(t.localeTag)}
              </time>
            </div>
          </button>
        ))}
        {!filtered.length && !listing && !failed && (
          <p data-testid="workspace-empty">
            {filtering ? t.sidebar.noMatches : t.sidebar.emptyHint}
          </p>
        )}
      </div>
      <button className="drop" data-testid="import-bundle" onClick={choose}>
        <FilePlus2 size={17} />
        {t.sidebar.importDrop}
      </button>
    </aside>
  );
  if (!narrow) return content;
  return (
    <dialog
      ref={dialog}
      className="workspaceDialog"
      aria-label={t.sidebar.workspace}
      onCancel={() => setOpen(false)}
      onClick={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      {content}
    </dialog>
  );
}
