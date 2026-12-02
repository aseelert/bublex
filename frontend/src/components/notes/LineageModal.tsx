/**
 * Lineage Modal
 * =============
 *
 * "Lineage graph" in the note's More menu. A full-size dialog with
 *
 *   - the flow graph of every note connected to the open note, left to right (same layout as the
 *     Lineage tab of the dependency viewer, utils/lineage.ts), and
 *   - a deadline strip below it: every linked activity with a due date on a calendar axis, a
 *     "today" line and a bar from the due date to today for overdue ones.
 *
 * Click a note to select it: the path upstream and downstream of it lights up (moving dots run
 * along the lines), everything else dims, its activities light up in the strip, and a banner
 * names the notes that block it. The side panel offers "Open note" and "Re-center here" (loads
 * the lineage around the selected note). Animations stop when the system asks for reduced motion.
 *
 * Data: one call, GET /api/notes/{id}/lineage. Titles and dates only, never note content.
 * Maths: utils/lineage.ts (layout) and utils/lineageTrace.ts (trace, blockers, deadline axis).
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Ban, ExternalLink, LocateFixed, Maximize2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { getNoteLineage, type LineageActivity, type NoteLineage } from '../../services/api/note-links.api';
import {
  DEFAULT_PLACE_OPTIONS,
  LINK_TYPE_LABELS,
  assignPorts,
  edgeGeometry,
  flowLabel,
  formatDay,
  layoutLineage,
  linkColor,
  placeLineage,
  relationFor,
  toDayNumber,
  truncate,
} from '../../utils/lineage';
import { blockersOf, buildDeadlineAxis, overdueDays, traceLineage, traceUpstream } from '../../utils/lineageTrace';
import { useEscapeClose } from '../../hooks/useDialogClose';
import '../../styles/lineage-modal.css';
import BxSelect from '../common/BxSelect';

interface LineageModalProps {
  noteId: number;
  onClose: () => void;
  onNavigateToNote?: (noteId: number) => void;
  onNavigateToActivity?: (activityId: number) => void;
}

const O = { ...DEFAULT_PLACE_OPTIONS, cardWidth: 250, columnGap: 70, rowGap: 38 };
const DEPTH_OPTIONS = [1, 2, 3, 5];
const MAX_STRIP_ROWS = 16;
const STRIP_ROW = 44;
const LABEL_W = 400;

const typeLabel = (t: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  );
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mq) return;
    const on = () => setReduced(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduced;
}

export default function LineageModal({ noteId, onClose, onNavigateToNote, onNavigateToActivity }: LineageModalProps) {
  useEscapeClose(onClose);
  const reducedMotion = useReducedMotion();
  const [rootId, setRootId] = useState(noteId);
  const [depth, setDepth] = useState(3);
  const [data, setData] = useState<NoteLineage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(noteId);
  const [selectedActivity, setSelectedActivity] = useState<number | null>(null);
  const [legendType, setLegendType] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; sl: number; st: number; moved: boolean } | null>(null);
  const [panning, setPanning] = useState(false);

  const zoomBy = useCallback((factor: number) => setZoom((z) => Math.min(3, Math.max(0.4, +(z * factor).toFixed(3)))), []);
  /** Calibrate: back to 100 % (the graph fits the width) and scrolled to the top left. */
  const calibrate = useCallback(() => {
    setZoom(1);
    canvasRef.current?.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
  }, []);
  // Ctrl/Cmd + wheel zooms (a plain wheel still scrolls). Needs a non-passive listener.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? 1.1 : 1 / 1.1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = canvasRef.current;
    if (!el || e.button !== 0) return;
    dragRef.current = { x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    const el = canvasRef.current;
    if (!d || !el) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    d.moved = true;
    setPanning(true);
    el.scrollLeft = d.sl - dx;
    el.scrollTop = d.st - dy;
  };
  const endDrag = () => {
    dragRef.current = null;
    setPanning(false);
  };
  /** A drag must not count as a click on a card or activity row. */
  const swallowClickAfterDrag = (e: React.MouseEvent) => {
    if (dragRef.current?.moved) {
      e.stopPropagation();
      e.preventDefault();
    }
  };
  const todayDay = useMemo(() => toDayNumber(new Date()) as number, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getNoteLineage(rootId, depth)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setSelected(rootId);
        setSelectedActivity(null);
      })
      .catch((e) => {
        if (!cancelled) setError(e?.response?.data?.detail || 'Could not load the lineage of this note.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rootId, depth]);

  const model = useMemo(() => {
    if (!data) return null;
    const nodesById = new Map(data.nodes.map((n) => [n.id, n]));
    const layout = layoutLineage(data.nodes, data.edges);
    const placement = placeLineage(layout, new Map(), O);
    const ports = assignPorts(layout.drawn, placement.nodes, O.cardHeight);
    const dated = data.activities
      .filter((a) => toDayNumber(a.due_date) !== null)
      .sort((a, b) => (toDayNumber(a.due_date) as number) - (toDayNumber(b.due_date) as number) || a.id - b.id);
    const strip = dated.slice(0, MAX_STRIP_ROWS);
    const width = Math.max(placement.width + 40, 1240);
    const offX = (width - placement.width) / 2;
    const axis = buildDeadlineAxis(
      strip.map((a) => toDayNumber(a.due_date) as number),
      todayDay,
      LABEL_W,
      width - 24,
    );
    return { nodesById, layout, placement, ports, strip, hiddenStrip: dated.length - strip.length, width, offX, axis };
  }, [data, todayDay]);

  const selectedAct = useMemo(
    () => (selectedActivity === null || !data ? null : data.activities.find((a) => a.id === selectedActivity) ?? null),
    [data, selectedActivity],
  );
  // A note selects its path both ways; an activity selects the full way back to the source.
  const trace = useMemo(() => {
    if (!model) return null;
    if (selectedAct) {
      const up = traceUpstream(selectedAct.note_ids, model.layout.drawn);
      return { lit: up.lit, edgeIds: up.edgeIds, upstream: up.lit, downstream: new Set<number>() };
    }
    return traceLineage(selected, model.layout.drawn);
  }, [model, selected, selectedAct]);
  const blockers = useMemo(() => (model && !selectedAct ? blockersOf(selected, model.layout.edges) : []), [model, selected, selectedAct]);

  const openNote = (id: number) => onNavigateToNote?.(id);
  const selectNote = (id: number) => {
    setSelectedActivity(null);
    setSelected(id);
  };

  // ------------------------------------------------------------------ drawing
  const renderGraph = () => {
    if (!model || !trace) return null;
    const { placement, ports, strip, axis, width, nodesById, offX } = model;
    const top = -placement.height / 2 - 24;
    const graphBottom = placement.height / 2 + 24;
    const stripTop = graphBottom + 80;
    const headH = 44;
    const stripHeight = headH + strip.length * STRIP_ROW + 28;
    const viewBox = `-20 ${top} ${width + 40} ${stripTop + stripHeight - top + 12}`;
    const rowY = (i: number) => stripTop + headH + i * STRIP_ROW + STRIP_ROW / 2;
    const gridBottom = stripTop + stripHeight - 22;
    const noteCenter = (id: number) => {
      const p = placement.nodes.get(id);
      return p ? { x: offX + p.x + p.width / 2, y: p.y + O.cardHeight } : null;
    };

    return (
      <svg className="lm-svg" style={{ width: `${zoom * 100}%`, minWidth: `${1100 * zoom}px` }} viewBox={viewBox} preserveAspectRatio="xMidYMin meet" role="img" aria-label="Lineage graph and activity deadlines">
        <defs>
          {Object.keys(LINK_TYPE_LABELS).map((type) => (
            <marker key={type} id={`lm-arrow-${type}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill={linkColor(type)} />
            </marker>
          ))}
        </defs>

        <g transform={`translate(${offX},0)`}>
          {model.layout.drawn.map((edge) => {
            const from = placement.nodes.get(edge.from);
            const to = placement.nodes.get(edge.to);
            if (!from || !to) return null;
            const g = edgeGeometry(from, to, O.cardHeight, ports.get(edge.id));
            const on = trace.edgeIds.has(edge.id) && (!legendType || edge.link_type === legendType);
            const type = LINK_TYPE_LABELS[edge.link_type] ? edge.link_type : 'related';
            const directed = !edge.soft;
            return (
              <g key={edge.id} className={on ? '' : 'lm-dim'}>
                <path
                  d={g.d}
                  fill="none"
                  stroke={linkColor(edge.link_type)}
                  strokeWidth={on ? (edge.link_type === 'blocks' ? 4 : 3) : 2}
                  strokeDasharray={edge.soft ? '2 5' : undefined}
                  strokeLinecap="round"
                  markerEnd={directed ? `url(#lm-arrow-${type})` : undefined}
                />
                {on && !reducedMotion && directed &&
                  [0, 1, 2].map((i) => (
                    <circle key={i} r={4} className="lm-particle" style={{ fill: linkColor(edge.link_type) }}>
                      <animateMotion dur="2.4s" begin={`${i * 0.8}s`} repeatCount="indefinite" path={g.d} />
                    </circle>
                  ))}
                {on && (
                  <text x={g.mid.x} y={g.mid.y - 6} textAnchor="middle" className="lm-edge-label" style={{ fill: linkColor(edge.link_type) }}>
                    {flowLabel(edge.link_type)}
                  </text>
                )}
              </g>
            );
          })}

          {[...placement.nodes.values()].map((p) => {
            const node = nodesById.get(p.id);
            if (!node) return null;
            const isSel = !selectedAct && p.id === selected;
            const lit = trace.lit.has(p.id);
            const blocked = blockersOf(p.id, model.layout.edges).length > 0;
            const acts = data!.activities.filter((a) => a.note_ids.includes(p.id));
            const od = acts.filter((a) => overdueDays(a.due_date, a.status, todayDay) > 0).length;
            return (
              <g
                key={p.id}
                transform={`translate(${p.x},${p.y})`}
                className={`lm-card${isSel ? ' is-selected' : ''}${lit ? '' : ' lm-dim'}${blocked ? ' is-blocked' : ''}${selectedAct && selectedAct.note_ids.includes(p.id) ? ' is-linked' : ''}`}
                role="button"
                tabIndex={0}
                aria-label={`${node.title}${blocked ? ', blocked' : ''}`}
                onClick={() => selectNote(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    selectNote(p.id);
                  }
                }}
              >
                <rect className="lm-card-box" width={p.width} height={O.cardHeight} rx={12} />
                <text x={12} y={23} className="lm-card-title">{truncate(node.title, 34)}</text>
                <text x={12} y={43} className="lm-card-meta">
                  {formatDay(toDayNumber(node.created_at))} · {typeLabel(node.meeting_type)}
                  {node.is_sensitive ? ' · Sensitive' : ''}
                  {acts.length > 0 ? ` · ◆${acts.length}${od ? ` (${od} overdue)` : ''}` : ''}
                </text>
              </g>
            );
          })}
        </g>

        {/* ---------------------------------------------------------- time grid + activities */}
        <rect x={-10} y={stripTop} width={width + 20} height={stripHeight} rx={14} className="lm-strip" />
        <text x={8} y={stripTop + 18} className="lm-strip-title">ACTIVITIES · DUE DATES</text>
        {strip.length === 0 && (
          <text x={LABEL_W} y={stripTop + 44} className="lm-strip-empty">No linked activity has a due date.</text>
        )}
        {strip.length > 0 && (
          <>
            {/* month header */}
            {axis.months.map((m, i) => {
              const next = axis.months[i + 1]?.x ?? width;
              return (
                <g key={m.day}>
                  <line x1={m.x} x2={m.x} y1={stripTop + 6} y2={gridBottom} className="lm-month-line" />
                  <text x={m.x + 6} y={stripTop + 18} className="lm-month" style={{ display: next - m.x < 40 ? 'none' : undefined }}>
                    {new Date(m.day * 86_400_000).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }).toUpperCase()}
                  </text>
                </g>
              );
            })}
            {/* row stripes */}
            {strip.map((a, i) => (
              <rect key={`s${a.id}`} x={0} y={stripTop + headH + i * STRIP_ROW} width={width} height={STRIP_ROW} className={i % 2 ? 'lm-row-stripe' : 'lm-row-plain'} />
            ))}
            {/* week grid + day labels */}
            {axis.ticks.map((t) => (
              <g key={t.day}>
                <line x1={t.x} x2={t.x} y1={stripTop + 26} y2={gridBottom} className="lm-tick" />
                <text x={t.x + 3} y={stripTop + 38} className="lm-tick-label">{formatDay(t.day)}</text>
              </g>
            ))}
            <line x1={axis.todayX} x2={axis.todayX} y1={stripTop + 24} y2={gridBottom} className="lm-today" />
            <rect x={axis.todayX - 38} y={gridBottom + 2} width={76} height={16} rx={8} className="lm-today-pill" />
            <text x={axis.todayX} y={gridBottom + 13.5} textAnchor="middle" className="lm-today-label">TODAY {formatDay(todayDay)}</text>
          </>
        )}
        {strip.map((a, i) => {
          const due = toDayNumber(a.due_date) as number;
          const x = axis.xOf(due);
          const y = rowY(i);
          const late = overdueDays(a.due_date, a.status, todayDay);
          const done = a.status === 'completed' || a.status === 'cancelled';
          const isSelAct = selectedActivity === a.id;
          const hit = isSelAct || (!selectedAct && a.note_ids.some((n) => trace.lit.has(n)));
          const color = done ? 'var(--lm-ok)' : late > 0 ? 'var(--lm-bad)' : 'var(--lm-warn)';
          const linked = a.note_ids.filter((n) => (isSelAct ? true : trace.lit.has(n)));
          return (
            <g
              key={a.id}
              className={`lm-act-row${hit ? '' : ' lm-dim'}${isSelAct ? ' is-selected' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={`${a.title}, due ${formatDay(due)}`}
              onClick={() => setSelectedActivity(isSelAct ? null : a.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedActivity(isSelAct ? null : a.id);
                }
              }}
            >
              <rect x={0} y={stripTop + headH + i * STRIP_ROW} width={width} height={STRIP_ROW} className="lm-act-hit" />
              {hit &&
                linked.map((n) => {
                  const c = noteCenter(n);
                  if (!c) return null;
                  const d = `M${c.x},${c.y} C${c.x},${y - 80} ${x},${y - 80} ${x},${y - 9}`;
                  return (
                    <g key={n}>
                      <path d={d} fill="none" stroke={color} strokeWidth={isSelAct ? 2.4 : 1.4} strokeDasharray="5 5" className={reducedMotion ? '' : 'lm-flow'} opacity={0.85} />
                      {isSelAct && !reducedMotion && (
                        <circle r={4} className="lm-particle" style={{ fill: color }}>
                          <animateMotion dur="2.2s" repeatCount="indefinite" path={d} keyPoints="1;0" keyTimes="0;1" calcMode="linear" />
                        </circle>
                      )}
                    </g>
                  );
                })}
              {late > 0 && (
                <>
                  <line x1={x} x2={axis.todayX} y1={y} y2={y} stroke={color} strokeWidth={5} opacity={0.3} strokeLinecap="round" />
                  <text x={(x + axis.todayX) / 2} y={y - 6} textAnchor="middle" className="lm-late-label" style={{ fill: color }}>{late}d overdue</text>
                </>
              )}
              <path d={`M${x},${y - 8} l8,8 l-8,8 l-8,-8z`} fill={color} className="lm-dia" />
              <text x={10} y={y + 4} className="lm-act-title">{truncate(a.title, 46)}</text>
              <text x={LABEL_W - 12} y={y + 4} textAnchor="end" className="lm-act-due" style={{ fill: color }}>{formatDay(due)}</text>
            </g>
          );
        })}
        {model.hiddenStrip > 0 && (
          <text x={10} y={stripTop + stripHeight - 8} className="lm-strip-empty">+{model.hiddenStrip} more activities with a due date</text>
        )}
      </svg>
    );
  };

  // ------------------------------------------------------------------ side panel
  const renderSide = () => {
    if (!model || !data || !trace) return null;
    if (selectedAct) {
      const late = overdueDays(selectedAct.due_date, selectedAct.status, todayDay);
      const chain = [...trace.lit]
        .map((id) => model.nodesById.get(id))
        .filter((n): n is NonNullable<typeof n> => !!n)
        .sort((a, b) => (toDayNumber(a.created_at) ?? 0) - (toDayNumber(b.created_at) ?? 0));
      return (
        <aside className="lm-side" aria-label="Selected activity">
          <div className="lm-chip lm-chip-info">Full lineage to the source · {chain.length} {chain.length === 1 ? 'note' : 'notes'}</div>
          <h3 className="lm-title">{selectedAct.title}</h3>
          <div className="lm-meta">
            Due {formatDay(toDayNumber(selectedAct.due_date))}
            {late > 0 ? ` · overdue ${late} days` : ''} · {selectedAct.status.replace('_', ' ')}
          </div>
          {selectedAct.owners.length > 0 && <div className="lm-meta">{selectedAct.owners.slice(0, 4).join(', ')}</div>}
          <div className="lm-actions">
            {onNavigateToActivity && (
              <button type="button" className="lm-btn lm-btn-primary" onClick={() => onNavigateToActivity(selectedAct.id)}>
                <ExternalLink className="w-3.5 h-3.5" /> Open activity
              </button>
            )}
            <button type="button" className="lm-btn" onClick={() => setSelectedActivity(null)}>Clear selection</button>
          </div>
          <h4>Notes, oldest first</h4>
          <ul className="lm-list">
            {chain.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => selectNote(n.id)}>
                  <span className="lm-row-title">{n.title}</span>
                  <span className="lm-muted">
                    {formatDay(toDayNumber(n.created_at))}
                    {selectedAct.note_ids.includes(n.id) ? ' · linked to this activity' : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      );
    }
    const node = model.nodesById.get(selected);
    if (!node) return null;
    const incoming = model.layout.edges.filter((e) => e.to === selected);
    const outgoing = model.layout.edges.filter((e) => e.from === selected);
    const acts: LineageActivity[] = data.activities.filter((a) => a.note_ids.includes(selected));
    const linkRow = (edge: (typeof incoming)[number], otherId: number, isTail: boolean) => {
      const other = model.nodesById.get(otherId);
      if (!other) return null;
      return (
        <li key={`${edge.id}-${isTail}`}>
          <button type="button" onClick={() => selectNote(otherId)}>
            <span className="lm-chip" style={{ color: linkColor(edge.link_type), borderColor: linkColor(edge.link_type) }}>
              {relationFor(edge.link_type, isTail)}
            </span>
            <span className="lm-row-title">{other.title}</span>
          </button>
        </li>
      );
    };
    return (
      <aside className="lm-side" aria-label="Selected note">
        <div className="lm-chip lm-chip-info">
          {trace.upstream.size - 1} upstream · {trace.downstream.size - 1} downstream
        </div>
        <h3 className="lm-title">{node.title}</h3>
        <div className="lm-meta">
          {formatDay(toDayNumber(node.created_at))} · {typeLabel(node.meeting_type)}
          {node.is_sensitive ? ' · Sensitive' : ''}
          {node.is_archived ? ' · Archived' : ''}
        </div>
        <div className="lm-actions">
          <button type="button" className="lm-btn lm-btn-primary" onClick={() => openNote(selected)}>
            <ExternalLink className="w-3.5 h-3.5" /> Open note
          </button>
          {selected !== rootId && (
            <button type="button" className="lm-btn" onClick={() => setRootId(selected)}>
              <LocateFixed className="w-3.5 h-3.5" /> Re-center here
            </button>
          )}
        </div>
        <h4>Comes from</h4>
        <ul className="lm-list">{incoming.length ? incoming.map((e) => linkRow(e, e.from, false)) : <li className="lm-muted">Origin of this chain</li>}</ul>
        <h4>Leads to</h4>
        <ul className="lm-list">{outgoing.length ? outgoing.map((e) => linkRow(e, e.to, true)) : <li className="lm-muted">End of chain</li>}</ul>
        <h4>Activities</h4>
        <ul className="lm-list">
          {acts.length === 0 && <li className="lm-muted">No linked activities</li>}
          {acts.map((a) => {
            const late = overdueDays(a.due_date, a.status, todayDay);
            return (
              <li key={a.id}>
                <button type="button" onClick={() => setSelectedActivity(a.id)} title="Show the full lineage of this activity">
                  <span className={`lm-chip ${late ? 'lm-chip-bad' : a.status === 'completed' ? 'lm-chip-ok' : ''}`}>
                    {late ? `Overdue ${late}d` : a.status === 'completed' ? 'Completed' : a.status === 'cancelled' ? 'Cancelled' : a.status === 'in_progress' ? 'In progress' : 'Open'}
                  </span>
                  <span className="lm-row-title">{a.title}</span>
                  <span className="lm-muted">{a.due_date ? `Due ${formatDay(toDayNumber(a.due_date))}` : 'No due date'}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <h4>Legend · click to filter</h4>
        <div className="lm-legend">
          {Object.keys(LINK_TYPE_LABELS).map((t) => (
            <button
              key={t}
              type="button"
              className={`lm-legend-item${legendType === t ? ' is-active' : ''}`}
              aria-pressed={legendType === t}
              onClick={() => setLegendType(legendType === t ? null : t)}
            >
              <i style={{ background: linkColor(t) }} />{t}
            </button>
          ))}
        </div>
      </aside>
    );
  };

  return (
    <div className="lm-overlay" role="dialog" aria-modal="true" aria-label="Lineage graph" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="lm-modal">
        <header className="lm-header">
          <h2>Lineage graph</h2>
          <span className="lm-sub">click a note for its path, or an activity for its full lineage to the source</span>
          <div className="lm-grow" />
          {rootId !== noteId && (
            <button type="button" className="lm-btn" onClick={() => setRootId(noteId)}>
              <ArrowLeft className="w-3.5 h-3.5" /> Back to open note
            </button>
          )}
          <label className="lm-depth">
            Depth
            <BxSelect value={depth} onChange={(e) => setDepth(Number(e.target.value))}>
              {DEPTH_OPTIONS.map((d) => <option key={d} value={d}>{d}</option>)}
            </BxSelect>
          </label>
          {data?.truncated && <span className="lm-warn">Showing the first 150 notes</span>}
          <button type="button" className="lm-btn lm-icon" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </header>
        <div className="lm-body">
          <div
            className={`lm-canvas${panning ? ' is-panning' : ''}`}
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endDrag}
            onPointerLeave={endDrag}
            onClickCapture={swallowClickAfterDrag}
          >
            {blockers.length > 0 && model && (
              <div className="lm-banner" role="status">
                <Ban className="w-3.5 h-3.5" /> Blocked by:{' '}
                <b>{blockers.map((b) => model.nodesById.get(b)?.title ?? `#${b}`).join(', ')}</b>
              </div>
            )}
            {!loading && !error && model && model.placement.nodes.size > 1 && (
              <div className="lm-controls" onPointerDown={(e) => e.stopPropagation()}>
                <button type="button" onClick={() => zoomBy(1.2)} aria-label="Zoom in" title="Zoom in"><ZoomIn className="w-4 h-4" /></button>
                <span className="lm-zoom-level" aria-live="polite">{Math.round(zoom * 100)}%</span>
                <button type="button" onClick={() => zoomBy(1 / 1.2)} aria-label="Zoom out" title="Zoom out"><ZoomOut className="w-4 h-4" /></button>
                <button type="button" onClick={calibrate} aria-label="Calibrate: fit to window" title="Calibrate: fit to window"><Maximize2 className="w-4 h-4" /></button>
              </div>
            )}
            {!loading && !error && model && model.placement.nodes.size > 1 && (
              <div className="lm-hint">Drag to move · Ctrl/⌘ + scroll to zoom</div>
            )}
            {loading && <div className="lm-state">Loading lineage…</div>}
            {error && !loading && <div className="lm-state lm-state-error">{error}</div>}
            {!loading && !error && model && model.placement.nodes.size <= 1 && (
              <div className="lm-state">This note has no links yet. Link it to other notes (More → Dependencies, or the related-notes panel) to see its lineage.</div>
            )}
            {!loading && !error && model && model.placement.nodes.size > 1 && renderGraph()}
          </div>
          {!loading && !error && renderSide()}
        </div>
      </div>
    </div>
  );
}
