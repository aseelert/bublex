/**
 * Lineage View
 * ============
 *
 * The "Lineage" tab of the note dependency viewer.
 *
 *   - A graph of the notes connected to the open note, laid out left to right: the origin on the
 *     left, follow-ups on the right (see utils/lineage.ts for how columns are chosen). Arrows use
 *     the link-type colours of the related-note stacks. Related notes form a chain, each joined
 *     to the note before it by date; every line has its own dot on the card it leaves. Drag to pan, scroll or use the buttons to
 *     zoom, click a note to open it.
 *   - Under every note, one timeline per linked activity with a due date: a line from the note
 *     (left end, at the note's date) to the activity (right end, at the due date). The dot on
 *     the line is "now": the closer to the activity, the less time is left.
 *
 * Data comes from one call (GET /api/notes/{id}/lineage). All maths lives in utils/lineage.ts.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Crosshair, Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { getNoteLineage, type LineageActivity, type LineageNode, type NoteLineage } from '../../services/api/note-links.api';
import {
  DEFAULT_PLACE_OPTIONS,
  assignPorts,
  LINK_TYPE_LABELS,
  TIMELINE_COLORS,
  activitiesOfNote,
  computeTimeline,
  dotX,
  edgeGeometry,
  firstName,
  flowLabel,
  formatDay,
  initialView,
  layoutLineage,
  limitList,
  linkColor,
  placeLineage,
  relationFor,
  statusShort,
  timelineActivitiesByNote,
  toDayNumber,
  truncate,
  zoomAt,
  type View,
} from '../../utils/lineage';
import '../../styles/lineage.css';
import BxSelect from '../common/BxSelect';

interface LineageViewProps {
  noteId: number;
  onNavigateToNote?: (noteId: number) => void;
  onNavigateToActivity?: (activityId: number) => void;
}

const MAX_TIMELINES_PER_NOTE = 4;
const DEPTH_OPTIONS = [1, 2, 3, 5];
const O = DEFAULT_PLACE_OPTIONS;
const TL_PAD = 14;

const typeLabel = (type: string) => (type ? type.charAt(0).toUpperCase() + type.slice(1) : '');

const STATUS_LABELS: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export default function LineageView({ noteId, onNavigateToNote, onNavigateToActivity }: LineageViewProps) {
  const [depth, setDepth] = useState(3);
  const [data, setData] = useState<NoteLineage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [panning, setPanning] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const canvasRef = useRef<HTMLDivElement>(null);
  const movedRef = useRef(false);
  const needsFitRef = useRef(true);
  const now = useMemo(() => new Date(), [data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getNoteLineage(noteId, depth)
      .then((result) => {
        if (cancelled) return;
        needsFitRef.current = true;
        setData(result);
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
  }, [noteId, depth]);

  // Layout: columns by link direction, then positions with room for the timelines.
  const model = useMemo(() => {
    if (!data) return null;
    const nodesById = new Map<number, LineageNode>(data.nodes.map((n) => [n.id, n]));
    const layout = layoutLineage(data.nodes, data.edges);
    const timelinesByNote = timelineActivitiesByNote(data.activities);
    const shown = new Map<number, { items: LineageActivity[]; hidden: number }>();
    const counts = new Map<number, number>();
    for (const [id, list] of timelinesByNote) {
      const overflow = list.length > MAX_TIMELINES_PER_NOTE;
      const { shown: items, hidden } = limitList(list, overflow ? MAX_TIMELINES_PER_NOTE - 1 : list.length);
      shown.set(id, { items, hidden });
      counts.set(id, items.length + (hidden > 0 ? 1 : 0));
    }
    const placement = placeLineage(layout, counts);
    const ports = assignPorts(layout.drawn, placement.nodes, O.cardHeight);
    return { nodesById, layout, shown, placement, ports };
  }, [data]);

  // Measure the canvas.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fitView = useCallback(() => {
    if (!model || size.width === 0) return;
    const root = model.placement.nodes.get(noteId);
    setView(
      initialView(
        { minX: 0, minY: -model.placement.height / 2, width: model.placement.width, height: model.placement.height },
        size,
        root ? { x: root.x + root.width / 2, y: root.y + root.height / 2 } : null,
      ),
    );
  }, [model, size, noteId]);

  // Fit once per loaded graph (not on every resize, which would undo the user's panning).
  useEffect(() => {
    if (needsFitRef.current && model && size.width > 0) {
      needsFitRef.current = false;
      fitView();
    }
  }, [model, size, fitView]);

  const centerOnRoot = () => {
    const root = model?.placement.nodes.get(noteId);
    if (!root) return;
    setView((v) => ({ ...v, x: size.width / 2 - (root.x + root.width / 2) * v.k, y: size.height / 2 - (root.y + root.height / 2) * v.k }));
  };

  // Wheel zoom needs a non-passive listener to stop the page from scrolling.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const factor = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0015));
      setView((v) => zoomAt(v, factor, event.clientX - rect.left, event.clientY - rect.top));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = view;
    movedRef.current = false;
    const onMove = (e: PointerEvent) => {
      const dx = e.clientX - startX;
      const dy = e.clientY - startY;
      if (!movedRef.current && Math.hypot(dx, dy) < 4) return;
      movedRef.current = true;
      setPanning(true);
      setView({ ...origin, x: origin.x + dx, y: origin.y + dy });
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setPanning(false);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const zoomBy = (factor: number) => setView((v) => zoomAt(v, factor, size.width / 2, size.height / 2));
  const openNote = (id: number) => {
    if (movedRef.current || id === noteId) return;
    onNavigateToNote?.(id);
  };
  const openActivity = (id: number) => {
    if (movedRef.current) return;
    onNavigateToActivity?.(id);
  };

  const ready = Boolean(data && model && !error);
  const stateMessage = error ? error : loading && !data ? 'Loading lineage...' : !ready ? 'No lineage data.' : null;

  const nodesById = model?.nodesById ?? new Map<number, LineageNode>();
  const layout = model?.layout ?? { columns: [], columnOf: new Map<number, number>(), edges: [], drawn: [] };
  const shown = model?.shown ?? new Map<number, { items: LineageActivity[]; hidden: number }>();
  const placement = model?.placement ?? { nodes: new Map(), width: 0, height: 0 };
  const ports = model?.ports ?? new Map();
  const lineage: NoteLineage = data ?? { root_note_id: noteId, depth, truncated: false, nodes: [], edges: [], activities: [] };
  const activeId = hovered ?? noteId;
  const active = nodesById.get(activeId);
  const activeActivities = activitiesOfNote(lineage.activities, activeId);
  const activeLinks = layout.edges.filter((e) => e.from === activeId || e.to === activeId);
  const linkTypesPresent = Array.from(new Set(lineage.edges.map((e) => e.link_type)));
  const isAlone = lineage.nodes.length === 1;
  const detail = (rootNote: LineageNode) => {
    const day = toDayNumber(rootNote.created_at);
    return [
      day === null ? null : formatDay(day),
      typeLabel(rootNote.meeting_type),
      rootNote.account_id !== nodesById.get(noteId)?.account_id ? rootNote.account_name : null,
    ].filter(Boolean).join(' · ');
  };

  return (
    <div className="lineage">
      <div className="lineage-toolbar">
        <label>
          Link depth{' '}
          <BxSelect value={depth} onChange={(e) => setDepth(Number(e.target.value))} aria-label="How many link levels to follow">
            {DEPTH_OPTIONS.map((d) => (
              <option key={d} value={d}>{d} {d === 1 ? 'level' : 'levels'}</option>
            ))}
          </BxSelect>
        </label>
        <span>{lineage.nodes.length} {lineage.nodes.length === 1 ? 'note' : 'notes'}, {lineage.activities.length} {lineage.activities.length === 1 ? 'activity' : 'activities'}</span>
        {lineage.truncated && <span className="lineage-warn">Large graph: showing the first {lineage.nodes.length} notes. Lower the depth to see less.</span>}
        {loading && <span>Updating...</span>}
      </div>

      <div className="lineage-body">
        <div
          ref={canvasRef}
          className={`lineage-canvas${panning ? ' is-panning' : ''}`}
          onPointerDown={startPan}
          data-testid="lineage-canvas"
        >
          {ready && (
          <svg role="img" aria-label="Lineage of linked notes from left to right, with activity timelines under each note">
            <defs>
              {Object.keys({ ...LINK_TYPE_LABELS }).map((type) => (
                <marker key={type} id={`lg-arrow-${type}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                  <path d="M0,0 L10,5 L0,10 z" style={{ fill: linkColor(type) }} />
                </marker>
              ))}
            </defs>
            <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
              {/* Arrows first, so cards stay on top */}
              {layout.drawn.map((edge) => {
                const from = placement.nodes.get(edge.from);
                const to = placement.nodes.get(edge.to);
                if (!from || !to) return null;
                const geometry = edgeGeometry(from, to, O.cardHeight, ports.get(edge.id));
                const related = hovered === null || edge.from === hovered || edge.to === hovered;
                const marker = LINK_TYPE_LABELS[edge.link_type] ? edge.link_type : 'related';
                return (
                  <g key={edge.id}>
                    <path
                      d={geometry.d}
                      className={`lg-edge${edge.backward ? ' is-backward' : ''}${edge.derived ? ' is-derived' : ''}${related ? '' : ' is-dim'}`}
                      style={{ stroke: linkColor(edge.link_type) }}
                      markerEnd={`url(#lg-arrow-${marker})`}
                    />
                    <circle
                      cx={geometry.start.x}
                      cy={geometry.start.y}
                      r={3.5}
                      className={`lg-edge-dot${related ? '' : ' is-dim'}`}
                      style={{ fill: linkColor(edge.link_type) }}
                    />
                    {view.k >= 0.5 && (
                      <text
                        x={geometry.mid.x}
                        y={geometry.mid.y - 5}
                        textAnchor="middle"
                        className={`lg-edge-label${related ? '' : ' is-dim'}`}
                        style={{ fill: linkColor(edge.link_type) }}
                      >
                        {flowLabel(edge.link_type)}
                      </text>
                    )}
                  </g>
                );
              })}

              {lineage.nodes.map((node) => {
                const place = placement.nodes.get(node.id);
                if (!place) return null;
                const timelines = shown.get(node.id);
                return (
                  <g key={node.id} transform={`translate(${place.x},${place.y})`}>
                    {timelines && (
                      <rect
                        className="lg-tl-bg"
                        x={0}
                        y={O.cardHeight - 10}
                        width={O.cardWidth}
                        height={place.timelineCount * O.timelineHeight + 10}
                        rx={10}
                      />
                    )}
                    <g
                      className={`lg-card${node.id === noteId ? ' is-root' : ''}${node.id === hovered ? ' is-active' : ''}${node.is_archived ? ' is-archived' : ''}`}
                      role="button"
                      tabIndex={0}
                      aria-label={`${node.title}${node.id === noteId ? ' (this note)' : ', open note'}`}
                      onClick={() => openNote(node.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onNavigateToNote?.(node.id);
                        }
                      }}
                      onMouseEnter={() => setHovered(node.id)}
                      onMouseLeave={() => setHovered(null)}
                      onFocus={() => setHovered(node.id)}
                      onBlur={() => setHovered(null)}
                    >
                      <title>{node.title}</title>
                      <rect className="card" x={0} y={0} width={O.cardWidth} height={O.cardHeight} rx={10} />
                      <text className="title" x={12} y={23}>{truncate(node.title || 'Untitled', 32)}</text>
                      <text className="sub" x={12} y={43}>
                        {truncate(`${node.is_sensitive ? 'Sensitive · ' : ''}${detail(node)}`, 42)}
                      </text>
                    </g>

                    {timelines?.items.map((activity, i) => {
                      const timeline = computeTimeline({
                        noteDate: node.created_at,
                        dueDate: activity.due_date,
                        status: activity.status,
                        completedAt: activity.completed_at,
                        now,
                      });
                      if (!timeline) return null;
                      const color = TIMELINE_COLORS[timeline.state];
                      const y0 = O.cardHeight + i * O.timelineHeight;
                      const x0 = TL_PAD;
                      const x1 = O.cardWidth - TL_PAD;
                      const cx = dotX(timeline.ratio, x0, x1);
                      const lineY = y0 + 24;
                      const tooltip = [
                        activity.title,
                        `${STATUS_LABELS[activity.status] || activity.status} · ${timeline.label}`,
                        `Due ${formatDay(timeline.dueDay)}${timeline.degenerate ? '' : `, from the note on ${formatDay(timeline.startDay)}`}`,
                        activity.owners.length ? `Owner: ${activity.owners.join(', ')}` : null,
                      ].filter(Boolean).join('\n');
                      return (
                        <g
                          key={`${activity.id}-${i}`}
                          className="lg-tl"
                          role="button"
                          tabIndex={0}
                          aria-label={`${activity.title}: ${timeline.label}`}
                          onClick={() => openActivity(activity.id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onNavigateToActivity?.(activity.id);
                            }
                          }}
                        >
                          <title>{tooltip}</title>
                          <text className="tl-title" x={x0} y={y0 + 12}>{truncate(activity.title, 24)}</text>
                          <text className="tl-status" x={x1} y={y0 + 12} textAnchor="end">
                            {truncate([firstName(activity.owners[0]), statusShort(activity.status)].filter(Boolean).join(' · '), 20)}
                          </text>
                          <line className="tl-track" x1={x0} y1={lineY} x2={x1} y2={lineY} />
                          <line className="tl-progress" x1={x0} y1={lineY} x2={cx} y2={lineY} style={{ stroke: color }} />
                          <rect className="tl-note" x={x0 - 3} y={lineY - 3} width={6} height={6} rx={1} />
                          <path className="tl-end" d={`M${x1},${lineY - 6} L${x1 + 6},${lineY} L${x1},${lineY + 6} L${x1 - 6},${lineY} z`} style={{ stroke: color }} />
                          <circle className="tl-now" cx={cx} cy={lineY} r={6} style={{ fill: color }} />
                          {!timeline.degenerate && <text className="tl-date" x={x0} y={y0 + 41}>{formatDay(timeline.startDay)}</text>}
                          <text className="tl-label" x={(x0 + x1) / 2} y={y0 + 41} textAnchor="middle" style={{ fill: color }}>{timeline.label}</text>
                          <text className="tl-date" x={x1} y={y0 + 41} textAnchor="end">{formatDay(timeline.dueDay)}</text>
                        </g>
                      );
                    })}
                    {timelines && timelines.hidden > 0 && (
                      <text className="lg-tl-more" x={TL_PAD} y={O.cardHeight + timelines.items.length * O.timelineHeight + 24}>
                        +{timelines.hidden} more with a due date, see the list on the right
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>
          )}
          {stateMessage && <div className="lineage-state">{stateMessage}</div>}

          <div className="lineage-controls">
            <button type="button" onClick={() => zoomBy(1.25)} title="Zoom in" aria-label="Zoom in"><ZoomIn className="w-4 h-4" /></button>
            <button type="button" onClick={() => zoomBy(0.8)} title="Zoom out" aria-label="Zoom out"><ZoomOut className="w-4 h-4" /></button>
            <button type="button" onClick={fitView} title="Fit the whole graph" aria-label="Fit the whole graph"><Maximize2 className="w-4 h-4" /></button>
            <button type="button" onClick={centerOnRoot} title="Go to this note" aria-label="Go to this note"><Crosshair className="w-4 h-4" /></button>
          </div>
          <div className="lineage-hint">
            {isAlone ? 'No linked notes yet. Link notes in the Links card next to the note to build a lineage.' : 'Drag to move, scroll to zoom, click a note to open it'}
          </div>
        </div>

        <aside className="lineage-side" aria-label="Details">
          {active && (
            <section>
              <h3>{activeId === noteId ? 'This note' : 'Note'}</h3>
              <p className="lineage-title">
                {active.title}
                {active.is_sensitive && <span className="lineage-chip">Sensitive</span>}
              </p>
              <div className="lineage-meta">{detail(active) || '—'}</div>
              {activeId !== noteId && (
                <button type="button" className="lineage-open" onClick={() => onNavigateToNote?.(activeId)}>Open note</button>
              )}
            </section>
          )}

          {activeLinks.length > 0 && (
            <section>
              <h3>Links</h3>
              <ul className="lineage-list">
                {activeLinks.map((edge) => {
                  const isTail = edge.from === activeId;
                  const other = nodesById.get(isTail ? edge.to : edge.from);
                  if (!other) return null;
                  return (
                    <li key={edge.id}>
                      <button type="button" onClick={() => onNavigateToNote?.(other.id)}>
                        <div className="row-title">{other.title}</div>
                        <div className="row-sub">
                          <span style={{ color: linkColor(edge.link_type), fontWeight: 600 }}>{relationFor(edge.link_type, isTail)}</span>
                          <span>{formatDay(toDayNumber(other.created_at))}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {activeActivities.length > 0 && (
            <section>
              <h3>Activities</h3>
              <ul className="lineage-list">
                {activeActivities.map((activity) => {
                  const timeline = computeTimeline({
                    noteDate: active?.created_at,
                    dueDate: activity.due_date,
                    status: activity.status,
                    completedAt: activity.completed_at,
                    now,
                  });
                  return (
                    <li key={activity.id}>
                      <button type="button" onClick={() => onNavigateToActivity?.(activity.id)}>
                        <div className="row-title">{activity.title}</div>
                        <div className="row-sub">
                          <span>{STATUS_LABELS[activity.status] || activity.status}{activity.owners.length ? ` · ${activity.owners.join(', ')}` : ''}</span>
                          <span style={timeline ? { color: TIMELINE_COLORS[timeline.state], fontWeight: 600 } : undefined}>
                            {timeline ? timeline.label : 'No due date'}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          <section>
            <h3>Legend</h3>
            <div className="lineage-legend">
              {linkTypesPresent.map((type) => (
                <div className="item" key={type}>
                  <span className="lineage-swatch" style={{ color: linkColor(type) }} />
                  <span>{LINK_TYPE_LABELS[type] || type}</span>
                </div>
              ))}
              {layout.drawn.some((e) => e.derived) && (
                <div className="item"><span className="lineage-swatch is-dotted" /><span>Related through a shared note, joined to the note before it</span></div>
              )}
              <div className="item"><span className="lineage-dot" style={{ background: TIMELINE_COLORS.upcoming }} /><span>Today on the line from the note to the due date</span></div>
              <div className="item"><span className="lineage-dot" style={{ background: TIMELINE_COLORS.soon }} /><span>Due within 2 days</span></div>
              <div className="item"><span className="lineage-dot" style={{ background: TIMELINE_COLORS.overdue }} /><span>Overdue</span></div>
              <div className="item"><span className="lineage-dot" style={{ background: TIMELINE_COLORS.done }} /><span>Done, at the completion date</span></div>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
