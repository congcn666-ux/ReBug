import { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, X, ArrowDownUp } from 'lucide-react';
import { Button } from '../ui/button';
import { requestLabel } from '../Overview';
import type { Detail } from '../../connection';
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
  const scroll = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<Selection>();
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
  const interactive = (type: Selection['type'], index: number, label: string) => ({
    role: 'button',
    tabIndex: 0,
    'aria-label': label,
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
          请求时序
        </h2>
        <div className="tools">
          <Button
            variant="ghost"
            size="icon"
            aria-label="缩小时间轴"
            disabled={zoom <= 1}
            onClick={() => setZoom(zoom / 2)}
          >
            <ZoomOut />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setZoom(1)} aria-label="重置缩放">
            {zoom}×
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="放大时间轴"
            disabled={zoom >= 16}
            onClick={() => setZoom(zoom * 2)}
          >
            <ZoomIn />
          </Button>
        </div>
      </div>
      <div ref={scroll} className="timeline">
        <svg width={w} height={height} aria-label="操作与网络瀑布图">
          <text x="16" y="23">
            相对时间 / ms
          </text>
          {ticks.map((t) => (
            <g key={t}>
              <text x={x(t + start)} y="23" textAnchor="middle">
                {Number(t.toPrecision(4))}
              </text>
              <path
                d={`M${x(t + start)} 32V${height}`}
                stroke="var(--line)"
                strokeDasharray="3 4"
              />
            </g>
          ))}
          <text x="16" y="66">
            用户操作 · {anchors.length}
          </text>
          <text x="16" y={base}>
            诊断事件 · {d.diagnostics.length}
          </text>
          <path d={`M0 ${base + 17}H${w}`} stroke="var(--line)" />
          {anchors.map((p, i) => {
            const a = d.actions[i]!;
            return (
              <g key={a.id} {...interactive('action', i, '操作 ' + (i + 1) + ' ' + a.type)}>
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
              <g {...interactive('diagnostic', i, '诊断 ' + e.message)}>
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
            const label = n.method + ' ' + requestLabel(n.url, d.snapshot.url);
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
              <g key={n.id} {...interactive('request', i, label)}>
                <title>{label}</title>
                <rect x="0" y={row.y - 26} width={w} height={52} fill="transparent" />
                <text x={16} y={row.y - 3}>
                  {label.length > 22 ? label.slice(0, 20) + '…' : label}
                </text>
                <text x={16} y={row.y + 15} style={{ fill: color }}>
                  {status || '中断'} · {Math.round(n.durationMs)} ms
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
              此录制没有网络请求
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
                <text x={(a.end + b.end) / 2} y={mid + 4} className="edge" textAnchor="middle">
                  {e.required ? '必要竞态' : '倒置'}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      <footer>
        {edges.length} 条竞态关系 · {edges.filter((e) => e.required).length} 条必要约束
        {!d.diagnostics.length ? ' · 未记录异常时间' : ''}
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
    <dialog ref={dialog} className="drawer" onClose={close} aria-label="事件检查">
      <div className="sectionTitle">
        <h2>{action ? '操作详情' : request ? '网络请求' : '异常详情'}</h2>
        <Button
          variant="ghost"
          size="icon"
          aria-label="关闭检查"
          onClick={() => dialog.current?.close()}
        >
          <X />
        </Button>
      </div>
      {action && (
        <>
          <h3>定位策略</h3>
          <pre>{JSON.stringify(action.locator ?? {}, null, 2)}</pre>
          <h3>操作</h3>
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
          <h3>响应 · {request.responseStatus}</h3>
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
          <h3>触发归属</h3>
          <pre>{triggers.map((e) => e.actionId + ' → ' + e.requestId).join('\n') || '无'}</pre>
          <h3>响应顺序</h3>
          <pre>
            {edges
              .map(
                (e) =>
                  e.beforeRequestId + ' → ' + e.afterRequestId + (e.required ? '（必要）' : ''),
              )
              .join('\n') || '无'}
          </pre>
        </>
      )}
    </dialog>
  );
}
