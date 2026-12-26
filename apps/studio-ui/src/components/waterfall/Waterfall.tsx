import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ZoomIn,
  ZoomOut,
  X,
  ArrowDownUp,
  Search,
  ChevronUp,
  ChevronDown,
  PanelRightOpen,
} from 'lucide-react';
import { Button } from '../ui/button';
import { requestLabel } from '../Overview';
import type { Detail } from '../../connection';
import { useI18n } from '../../i18n';
import './waterfall.css';

type Selection = { type: 'action' | 'request' | 'diagnostic'; index: number };
const left = 196;
function layout(d: Detail, width: number) {
  let start = Infinity,
    end = 0;
  for (const e of [...d.actions, ...d.diagnostics]) {
    start = Math.min(start, e.perfTime);
    end = Math.max(end, e.perfTime);
  }
  for (const n of d.network) {
    start = Math.min(start, n.startPerfTime);
    end = Math.max(end, n.endPerfTime);
  }
  if (!Number.isFinite(start)) start = 0;
  const span = Math.max(end - start, 1);
  const scale = (width - left - 65) / span;
  const x = (t: number) => left + (t - start) * scale;
  const targetStep = 90 / scale;
  const unit = 10 ** Math.floor(Math.log10(targetStep));
  const step = unit * ([1, 2, 5, 10].find((k) => k * unit >= targetStep) ?? 10);
  const ticks = Array.from({ length: 1 + Math.floor(span / step) }, (_, i) => i * step);
  const laneEnds: number[] = [];
  const anchors = d.actions.map((a) => {
    const pos = x(a.perfTime);
    let lane = laneEnds.findIndex((limit) => limit <= pos);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = pos + 60;
    return { x: pos, y: 62 + lane * 29 };
  });
  const base = 103 + Math.max(0, laneEnds.length - 1) * 29;
  const rows = d.network.map((n, i) => ({
    x: x(n.startPerfTime),
    end: x(n.endPerfTime),
    y: base + 52 + i * 63,
  }));
  const points = new Map(d.network.map((n, i) => [n.id, rows[i]!]));
  const height = base + Math.max(1, rows.length) * 63 + 30;
  return { ticks, x, start, anchors, base, rows, points, height };
}

export function Waterfall({ detail: d }: { detail: Detail }) {
  const { t } = useI18n();
  const scroll = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<Selection>();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const requests = useMemo(
    () =>
      d.network.map((n) => {
        const label = n.method + ' ' + requestLabel(n.url, d.snapshot.url);
        return {
          label,
          text: [label, n.url, n.responseStatus ?? t.waterfall.aborted, n.id]
            .join(' ')
            .toLowerCase(),
        };
      }),
    [d, t],
  );
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = terms.length
    ? requests.flatMap(({ text }, i) => (terms.every((term) => text.includes(term)) ? [i] : []))
    : [];
  const position = cursor < matches.length ? cursor : 0;
  const current = matches[position];
  const matched = new Set(matches);
  function step(delta: number) {
    if (matches.length) setCursor((position + matches.length + delta) % matches.length);
  }
  function clear() {
    setQuery('');
    setCursor(0);
    search.current?.focus();
  }
  useEffect(() => {
    const el = scroll.current!;
    const observer = new ResizeObserver(() => setWidth(Math.max(760, el.clientWidth)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const w = Math.round(width * zoom);
  const { ticks, x, start, anchors, base, rows, points, height } = useMemo(
    () => layout(d, w),
    [d, w],
  );
  const edges = d.causalGraph.responseOrderEdges.filter((e) => e.isInversion || e.required);
  // Keep the full timeline and all race edges. Only pan the scrollport, never the page.
  useEffect(() => {
    const el = scroll.current;
    if (!el || current === undefined) return;
    const row = rows[current]!;
    if (row.y - 26 < el.scrollTop || row.y + 26 > el.scrollTop + el.clientHeight)
      el.scrollTop = row.y - el.clientHeight / 2;
    const center = (row.x + row.end) / 2;
    if (center < el.scrollLeft || center > el.scrollLeft + el.clientWidth)
      el.scrollLeft = center - el.clientWidth / 2;
  }, [current, rows]);
  const interactive = (type: Selection['type'], index: number, label: string, testId: string) => ({
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
    'data-testid': testId,
    className: 'mark',
    onClick: () => setSelected({ type, index }),
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setSelected({ type, index });
      }
    },
  });
  return (
    <section className="surface waterfall">
      <div className="sectionTitle">
        <h2>
          <ArrowDownUp size={17} />
          {t.waterfall.title}
        </h2>
        <div className="tools">
          <Button
            variant="ghost"
            size="icon"
            aria-label={t.waterfall.zoomOut}
            data-testid="zoom-out"
            disabled={zoom <= 1}
            onClick={() => setZoom(zoom / 2)}
          >
            <ZoomOut />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setZoom(1)}
            aria-label={t.waterfall.resetZoom}
            data-testid="zoom-reset"
          >
            {zoom}×
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t.waterfall.zoomIn}
            data-testid="zoom-in"
            disabled={zoom >= 16}
            onClick={() => setZoom(zoom * 2)}
          >
            <ZoomIn />
          </Button>
        </div>
      </div>
      {requests.length > 0 && (
        <div className="requestSearch">
          <div className="requestControls">
            <label className="search">
              <Search size={15} aria-hidden />
              <input
                ref={search}
                data-testid="wf-search"
                aria-label={t.waterfall.search}
                placeholder={t.waterfall.search}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setCursor(0);
                }}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'Escape') clear();
                  if (event.key !== 'Enter' || current === undefined) return;
                  event.preventDefault();
                  if (matches.length === 1 || event.ctrlKey || event.metaKey)
                    setSelected({ type: 'request', index: current });
                  else step(event.shiftKey ? -1 : 1);
                }}
              />
            </label>
            {query && (
              <Button size="icon" variant="ghost" aria-label={t.waterfall.clear} onClick={clear}>
                <X />
              </Button>
            )}
            <span role="status" data-testid="wf-count">
              {terms.length
                ? matches.length
                  ? position + 1 + ' / ' + matches.length
                  : t.waterfall.noMatch
                : null}
            </span>
            {matches.length > 1 && (
              <>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t.waterfall.previous}
                  onClick={() => step(-1)}
                >
                  <ChevronUp />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={t.waterfall.next}
                  onClick={() => step(1)}
                >
                  <ChevronDown />
                </Button>
              </>
            )}
          </div>
          {current !== undefined && (
            <button
              className="requestMatch"
              data-testid="wf-open"
              onClick={() => setSelected({ type: 'request', index: current })}
            >
              <PanelRightOpen size={16} aria-hidden />
              <span>{t.waterfall.inspect}</span>
              <code>{requests[current]!.label}</code>
            </button>
          )}
        </div>
      )}
      <div ref={scroll} className="timeline">
        <svg width={w} height={height} aria-label={t.waterfall.svgAria}>
          <text x="16" y="23">
            {t.waterfall.relativeTime}
          </text>
          {ticks.map((tick) => (
            <g key={tick}>
              <text x={x(tick + start)} y="23" textAnchor="middle">
                {Number(tick.toPrecision(4))}
              </text>
              <path
                d={`M${x(tick + start)} 32V${height}`}
                stroke="var(--line)"
                strokeDasharray="3 4"
              />
            </g>
          ))}
          <text x="16" y="66">
            {t.waterfall.actionsRow(anchors.length)}
          </text>
          <text x="16" y={base}>
            {t.waterfall.diagnosticsRow(d.diagnostics.length)}
          </text>
          <path d={`M0 ${base + 17}H${w}`} stroke="var(--line)" />
          {anchors.map((p, i) => {
            const a = d.actions[i]!;
            return (
              <g
                key={a.id}
                {...interactive(
                  'action',
                  i,
                  t.waterfall.actionAria(i + 1, a.type),
                  `wf-action-${i}`,
                )}
              >
                <title>
                  {a.type} · {a.locator?.testId ?? a.url}
                </title>
                <rect x={p.x - 6} y={p.y - 12} width={54} height={23} rx={4} fill="var(--muted)" />
                <circle cx={p.x} cy={p.y} r={4} fill="var(--primary)" />
                <text x={p.x + 8} y={p.y + 4}>
                  {a.type}
                </text>
              </g>
            );
          })}
          {d.diagnostics.map((e, i) => (
            <g key={e.id}>
              <path
                pointerEvents="none"
                d={`M${x(e.perfTime)} 33V${height}`}
                stroke="var(--danger)"
                strokeDasharray="5 5"
              />
              <g
                {...interactive(
                  'diagnostic',
                  i,
                  t.waterfall.diagnosticAria(e.message),
                  `wf-diag-${i}`,
                )}
              >
                <title>{e.message}</title>
                <rect
                  x={x(e.perfTime) - 12}
                  y={base - 18}
                  width={24}
                  height={24}
                  fill="transparent"
                />
                <path d={`M${x(e.perfTime)} ${base - 14}l9 16h-18z`} fill="var(--danger)" />
              </g>
            </g>
          ))}
          {rows.map((row, i) => {
            const n = d.network[i]!;
            const label = requests[i]!.label;
            const status = n.responseStatus ?? 0;
            const color =
              !status || status >= 500
                ? 'var(--danger)'
                : status >= 400
                  ? 'var(--warn)'
                  : status >= 300
                    ? 'var(--primary)'
                    : 'var(--success)';
            return (
              <g
                key={n.id}
                {...interactive('request', i, label, `wf-req-${i}`)}
                aria-current={i === current ? 'true' : undefined}
                data-match={matched.has(i) ? 'true' : undefined}
              >
                <title>{label}</title>
                <rect
                  className="rowBackground"
                  x="0"
                  y={row.y - 26}
                  width={w}
                  height={52}
                  fill="transparent"
                />
                <text x={16} y={row.y - 3}>
                  {label.length > 22 ? label.slice(0, 20) + '…' : label}
                </text>
                <text x={16} y={row.y + 15} style={{ fill: color }}>
                  {status || t.waterfall.aborted} · {Math.round(n.durationMs)} ms
                </text>
                <rect
                  x={row.x}
                  y={row.y - 7}
                  width={Math.max(3, row.end - row.x)}
                  height={14}
                  rx={4}
                  fill={color}
                  opacity={0.75}
                />
                <circle cx={row.end} cy={row.y} r="4" fill="var(--fg)" />
              </g>
            );
          })}
          {!rows.length && (
            <text x={16} y={base + 56}>
              {t.waterfall.noNetwork}
            </text>
          )}
          {edges.map((e, i) => {
            const a = points.get(e.beforeRequestId),
              b = points.get(e.afterRequestId);
            if (!a || !b) return null;
            const mid = (a.y + b.y) / 2;
            return (
              <g key={i} pointerEvents="none">
                <path
                  d={`M${a.end} ${a.y}C${a.end} ${mid},${b.end} ${mid},${b.end} ${b.y}`}
                  stroke="var(--warn)"
                  strokeWidth="2.5"
                  fill="none"
                />
                <text
                  x={(a.end + b.end) / 2}
                  y={mid + 4}
                  className="edge"
                  textAnchor="middle"
                  data-testid="wf-race-edge"
                >
                  {e.required ? t.waterfall.requiredRace : t.waterfall.inversion}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <footer>
        {t.waterfall.footer(
          edges.length,
          edges.filter((e) => e.required).length,
          !d.diagnostics.length,
        )}
      </footer>
      {selected && <Drawer detail={d} selected={selected} close={() => setSelected(undefined)} />}
    </section>
  );
}

function Drawer({
  detail: d,
  selected: s,
  close,
}: {
  detail: Detail;
  selected: Selection;
  close: () => void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const action = s.type === 'action' ? d.actions[s.index] : undefined;
  const request = s.type === 'request' ? d.network[s.index] : undefined;
  const diagnostic = s.type === 'diagnostic' ? d.diagnostics[s.index] : undefined;
  const triggers = d.causalGraph.actionTriggers.filter(
    (e) => e.actionId === action?.id || e.requestId === request?.id,
  );
  const related = new Set(triggers.map((e) => e.requestId));
  if (request) related.add(request.id);
  const edges = d.causalGraph.responseOrderEdges.filter(
    (e) => related.has(e.beforeRequestId) || related.has(e.afterRequestId),
  );
  return (
    <dialog
      ref={dialog}
      className="drawer"
      data-testid="event-drawer"
      onClose={close}
      aria-label={t.waterfall.drawerAria}
    >
      <div className="sectionTitle">
        <h2>
          {action
            ? t.waterfall.actionDetails
            : request
              ? t.waterfall.networkRequest
              : t.waterfall.diagnosticDetails}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t.waterfall.closeDrawer}
          data-testid="drawer-close"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </Button>
      </div>
      {action && (
        <>
          <h3>{t.waterfall.locatorStrategy}</h3>
          <pre>{JSON.stringify(action.locator ?? {}, null, 2)}</pre>
          <h3>{t.waterfall.actionHeading}</h3>
          <pre>
            {action.type} {action.value} · {action.url}
          </pre>
        </>
      )}
      {request && (
        <>
          <h3>
            {request.method} {request.url}
          </h3>
          <pre>
            {JSON.stringify(request.requestHeaders, null, 2)}
            {'\n'}
            {request.requestBody}
          </pre>
          <h3>{t.waterfall.responseHeading(request.responseStatus)}</h3>
          <pre>
            {JSON.stringify(request.responseHeaders ?? {}, null, 2)}
            {'\n'}
            {request.responseBody ?? request.errorText}
          </pre>
        </>
      )}
      {diagnostic ? (
        <pre>{JSON.stringify(diagnostic, null, 2)}</pre>
      ) : (
        <>
          <h3>{t.waterfall.triggerAttribution}</h3>
          <pre>
            {triggers.map((e) => e.actionId + ' → ' + e.requestId).join('\n') || t.waterfall.none}
          </pre>
          <h3>{t.waterfall.responseOrder}</h3>
          <pre>
            {edges
              .map(
                (e) =>
                  e.beforeRequestId +
                  ' → ' +
                  e.afterRequestId +
                  (e.required ? t.waterfall.requiredSuffix : ''),
              )
              .join('\n') || t.waterfall.none}
          </pre>
        </>
      )}
    </dialog>
  );
}
