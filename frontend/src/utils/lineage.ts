/**
 * Lineage graph and activity timeline maths
 * =========================================
 *
 * Pure functions behind the "Lineage" view of the note dependency viewer
 * (components/notes/LineageView.tsx). No React, no DOM, so everything is unit tested.
 *
 * Two parts:
 *   1. Timeline: the line from a note (its date) to a linked activity (its due date) and the
 *      "now" dot on it. All dates are compared as whole calendar days, never as instants, so a
 *      date-only due date ("2026-10-12") never shifts with the time zone.
 *   2. Lineage layout: ranks the linked notes into columns, origin on the left and follow-ups
 *      to the right, and places them with enough height for their timelines. Undirected links
 *      (related, duplicate) are drawn as a chain from each note to the note before it, not as a
 *      star around the note that happens to be open.
 */

// --------------------------------------------------------------------------- dates

const MS_PER_DAY = 86_400_000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Day number (days since 1970-01-01 of a calendar date) built from year/month/day parts. */
function dayNumberOf(year: number, monthIndex: number, day: number): number {
  return Math.round(Date.UTC(year, monthIndex, day) / MS_PER_DAY);
}

/**
 * Calendar day of a backend value as a day number, or null when it cannot be read.
 *
 * - "2026-10-12" (due dates): that exact calendar day, no time zone involved.
 * - A date-time with an offset or "Z": the local calendar day of that instant.
 * - A date-time without an offset (the backend stores UTC without writing it): read as UTC,
 *   then shown as the local calendar day.
 */
export function toDayNumber(value: string | Date | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : dayNumberOf(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const dateOnly = DATE_ONLY.exec(value.trim());
  if (dateOnly) return dayNumberOf(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
  let text = value.trim();
  if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(text)) text = `${text.replace(' ', 'T')}Z`;
  const instant = new Date(text);
  return Number.isNaN(instant.getTime()) ? null : toDayNumber(instant);
}

/** A day number formatted for labels ("12 Oct"). */
export function formatDay(day: number | null, locale?: string): string {
  if (day === null) return '';
  const date = new Date(day * MS_PER_DAY);
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// --------------------------------------------------------------------------- timeline

export type TimelineState = 'upcoming' | 'soon' | 'due-today' | 'overdue' | 'done' | 'cancelled';

export interface TimelineInput {
  /** Date of the note the line starts at (created_at). */
  noteDate?: string | Date | null;
  /** Due date of the activity (YYYY-MM-DD). No due date means no line. */
  dueDate?: string | null;
  /** Activity status: open, in_progress, completed, cancelled. */
  status?: string | null;
  /** When a completed activity was completed. */
  completedAt?: string | null;
  /** The current moment; injectable for tests. */
  now?: Date;
}

export interface Timeline {
  /** Where the dot sits on the line: 0 = at the note, 1 = at the activity. Always within 0..1. */
  ratio: number;
  state: TimelineState;
  /** Days until the due date; negative when overdue. Based on today, even for finished activities. */
  daysLeft: number;
  /** "3 days left", "Due today", "2 days overdue", "Done 1 day early" ... */
  label: string;
  /** Length of the line in days (0 when the due date is on or before the note date). */
  totalDays: number;
  /** True when the due date is not after the note date: the line has no real length. */
  degenerate: boolean;
  startDay: number;
  dueDay: number;
}

/** "1 day" / "3 days". */
export function pluralDays(count: number): string {
  const n = Math.abs(count);
  return `${n} ${n === 1 ? 'day' : 'days'}`;
}

/** Wording for an open activity: "3 days left", "Due today", "2 days overdue". */
export function remainingLabel(daysLeft: number): string {
  if (daysLeft === 0) return 'Due today';
  if (daysLeft > 0) return `${pluralDays(daysLeft)} left`;
  return `${pluralDays(daysLeft)} overdue`;
}

function doneLabel(completedDay: number | null, dueDay: number): string {
  if (completedDay === null) return 'Done';
  const diff = dueDay - completedDay;
  if (diff === 0) return 'Done on time';
  return diff > 0 ? `Done ${pluralDays(diff)} early` : `Done ${pluralDays(diff)} late`;
}

const clamp01 = (value: number) => (value < 0 ? 0 : value > 1 ? 1 : value);

/**
 * Position and wording of the "now" dot for one activity on the line from its note.
 *
 * - No due date (or an unreadable one): null, no line is drawn.
 * - The dot's position is the share of the time between the note date and the due date that has
 *   passed. It reaches the end on the due date and stays there when overdue (clamped).
 * - Due date on or before the note date: the line has no length; the dot is at the end once the
 *   due day has come, otherwise at the start.
 * - Completed: the dot sits where the work was completed (at the end when the date is unknown or
 *   later than the due date), in the "done" state.
 * - Cancelled: positioned like an open activity but in the "cancelled" state.
 */
export function computeTimeline(input: TimelineInput): Timeline | null {
  const dueDay = toDayNumber(input.dueDate);
  if (dueDay === null) return null;
  const today = toDayNumber(input.now ?? new Date()) as number;
  const noteDay = toDayNumber(input.noteDate);
  const startDay = noteDay === null ? Math.min(today, dueDay) : noteDay;
  const totalDays = Math.max(dueDay - startDay, 0);
  const degenerate = dueDay <= startDay;
  const daysLeft = dueDay - today;

  const positionAt = (day: number) => (degenerate ? (day >= dueDay ? 1 : 0) : clamp01((day - startDay) / totalDays));
  const base = { totalDays, degenerate, startDay, dueDay, daysLeft };

  if (input.status === 'completed') {
    const completedDay = toDayNumber(input.completedAt);
    return {
      ...base,
      ratio: completedDay === null ? 1 : positionAt(completedDay),
      state: 'done',
      label: doneLabel(completedDay, dueDay),
    };
  }
  if (input.status === 'cancelled') {
    return { ...base, ratio: positionAt(today), state: 'cancelled', label: 'Cancelled' };
  }
  const state: TimelineState = daysLeft < 0 ? 'overdue' : daysLeft === 0 ? 'due-today' : daysLeft <= 2 ? 'soon' : 'upcoming';
  return { ...base, ratio: positionAt(today), state, label: remainingLabel(daysLeft) };
}

/** x of the dot on a line from x0 to x1. */
export function dotX(ratio: number, x0: number, x1: number): number {
  return x0 + clamp01(ratio) * (x1 - x0);
}

/** Design token (CSS variable) per timeline state, so light and dark mode follow the theme. */
export const TIMELINE_COLORS: Record<TimelineState, string> = {
  upcoming: 'var(--color-info)',
  soon: 'var(--color-warning)',
  'due-today': 'var(--color-warning)',
  overdue: 'var(--color-error)',
  done: 'var(--color-success)',
  cancelled: 'var(--color-text-tertiary)',
};

// --------------------------------------------------------------------------- activities per note

export interface LineageActivityLite {
  id: number;
  title: string;
  status: string;
  due_date: string | null;
  completed_at: string | null;
  note_ids: number[];
  owners: string[];
}

/** Activities with a due date by note, soonest first. An activity linked to several notes appears under each. */
export function timelineActivitiesByNote<T extends LineageActivityLite>(activities: T[]): Map<number, T[]> {
  const byNote = new Map<number, T[]>();
  for (const activity of activities) {
    if (!activity.due_date || toDayNumber(activity.due_date) === null) continue;
    for (const noteId of activity.note_ids) {
      const list = byNote.get(noteId) ?? [];
      list.push(activity);
      byNote.set(noteId, list);
    }
  }
  for (const list of byNote.values()) {
    list.sort((a, b) => (toDayNumber(a.due_date) as number) - (toDayNumber(b.due_date) as number) || a.id - b.id);
  }
  return byNote;
}

/** All activities of a note, dated or not (for the details panel). */
export function activitiesOfNote<T extends LineageActivityLite>(activities: T[], noteId: number): T[] {
  return activities.filter((a) => a.note_ids.includes(noteId));
}

/** Keeps the first `max` items and says how many were left out. */
export function limitList<T>(items: T[], max: number): { shown: T[]; hidden: number } {
  return { shown: items.slice(0, max), hidden: Math.max(items.length - max, 0) };
}

// --------------------------------------------------------------------------- link types

export const LINK_TYPE_LABELS: Record<string, string> = {
  related: 'Related',
  follows: 'Follows',
  blocks: 'Blocks',
  references: 'References',
  duplicate: 'Duplicate',
};

/** Colours match the related-note stacks (blue, green, red, grey, purple), as design tokens. */
export const LINK_TYPE_COLORS: Record<string, string> = {
  related: 'var(--color-info)',
  follows: 'var(--color-success)',
  blocks: 'var(--color-error)',
  references: 'var(--color-text-tertiary)',
  duplicate: 'var(--lineage-duplicate, #7c3aed)',
};

export function linkColor(linkType: string): string {
  return LINK_TYPE_COLORS[linkType] ?? LINK_TYPE_COLORS.related;
}

/**
 * Label of an arrow in the graph, read from the arrow's tail to its head (left to right):
 * "A  --Followed by-->  B", "A  --Blocks-->  B", "A  --Referenced by-->  B".
 */
export function flowLabel(linkType: string): string {
  switch (linkType) {
    case 'follows': return 'Followed by';
    case 'blocks': return 'Blocks';
    case 'references': return 'Referenced by';
    case 'duplicate': return 'Duplicate';
    case 'related': return 'Related';
    default: return linkType;
  }
}

/**
 * How a note relates to the one at the other end of an arrow, from the note's own point of view.
 * `isTail` = this note is the earlier one (arrow starts here): "Followed by", "Blocks", "Referenced by";
 * otherwise "Follows", "Blocked by", "References".
 */
export function relationFor(linkType: string, isTail: boolean): string {
  if (isTail) return flowLabel(linkType);
  switch (linkType) {
    case 'follows': return 'Follows';
    case 'blocks': return 'Blocked by';
    case 'references': return 'References';
    default: return flowLabel(linkType);
  }
}

// --------------------------------------------------------------------------- layering

export interface LineageNodeLite {
  id: number;
  created_at?: string | null;
}

export interface LineageEdgeLite {
  id: number;
  /** As stored: source -> target. */
  source: number;
  target: number;
  link_type: string;
}

export interface FlowEdge extends LineageEdgeLite {
  /** The earlier note (arrow tail). */
  from: number;
  /** The later note (arrow head). */
  to: number;
  /** True for links without a direction (related, duplicate): ordered by note date. */
  soft: boolean;
  /** True when the edge had to point backwards (right to left) to avoid a cycle. */
  backward: boolean;
  /**
   * True for a line that is drawn but is not a stored link: two related notes that are only
   * linked through a common note, joined so the lineage reads as a chain. Its id is negative.
   */
  derived?: boolean;
}

const createdKey = (node: LineageNodeLite): number => toDayNumberOrInstant(node.created_at);

function toDayNumberOrInstant(value: string | null | undefined): number {
  if (!value) return Number.MAX_SAFE_INTEGER;
  const day = toDayNumber(value);
  return day === null ? Number.MAX_SAFE_INTEGER : day;
}

/** Oldest first, ties by id. */
export function compareNodes(a: LineageNodeLite, b: LineageNodeLite): number {
  const byDate = createdKey(a) - createdKey(b);
  if (byDate !== 0) return byDate;
  const exact = Date.parse(a.created_at ?? '') - Date.parse(b.created_at ?? '');
  if (Number.isFinite(exact) && exact !== 0) return exact;
  return a.id - b.id;
}

/**
 * Which note is earlier. follows: the source. blocks: the blocker (target). references: the
 * referenced note (target). related/duplicate have no direction: the older note comes first.
 */
export function orientEdge(edge: LineageEdgeLite, nodesById: Map<number, LineageNodeLite>): { from: number; to: number; soft: boolean } {
  switch (edge.link_type) {
    case 'follows':
      return { from: edge.source, to: edge.target, soft: false };
    case 'blocks':
    case 'references':
      return { from: edge.target, to: edge.source, soft: false };
    default: {
      const a = nodesById.get(edge.source);
      const b = nodesById.get(edge.target);
      const sourceFirst = !a || !b || compareNodes(a, b) <= 0;
      return sourceFirst ? { from: edge.source, to: edge.target, soft: true } : { from: edge.target, to: edge.source, soft: true };
    }
  }
}

export interface LineageLayout {
  /** Note ids per column, column 0 = origin (left), each column ordered top to bottom. */
  columns: number[][];
  columnOf: Map<number, number>;
  /** Every stored link with its direction (for the details panel). */
  edges: FlowEdge[];
  /** The lines to draw: directed links as stored, undirected ones as a chain by date. */
  drawn: FlowEdge[];
}

/**
 * Lines to draw for the undirected links (related, duplicate).
 *
 * Notes joined by such links form groups. Inside a group the notes are put in date order and
 * every note is joined to the one before it, so five older notes that are all "related" to the
 * open one read as a chain (oldest, ..., newest) instead of five lines into the open note. A
 * stored link between two neighbours of the chain is used as it is; two neighbours without one
 * get a derived line (negative id). Neighbours that a directed link already joins get no extra line.
 */
function chainUndirected(flow: FlowEdge[], nodesById: Map<number, LineageNodeLite>): FlowEdge[] {
  const soft = flow.filter((e) => e.soft);
  if (soft.length === 0) return [];
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let root = id;
    while ((parent.get(root) ?? root) !== root) root = parent.get(root) as number;
    parent.set(id, root);
    return root;
  };
  for (const edge of soft) parent.set(find(edge.from), find(edge.to));

  const groups = new Map<number, LineageNodeLite[]>();
  for (const id of new Set(soft.flatMap((e) => [e.from, e.to]))) {
    const root = find(id);
    groups.set(root, [...(groups.get(root) ?? []), nodesById.get(id) as LineageNodeLite]);
  }
  const pairKey = (a: number, b: number) => (a < b ? `${a}:${b}` : `${b}:${a}`);
  const directedPairs = new Set(flow.filter((e) => !e.soft).map((e) => pairKey(e.from, e.to)));
  const chained: FlowEdge[] = [];
  let derivedId = 0;
  for (const members of groups.values()) {
    members.sort(compareNodes);
    for (let i = 1; i < members.length; i++) {
      const [before, after] = [members[i - 1].id, members[i].id];
      const stored = soft.filter((e) => pairKey(e.from, e.to) === pairKey(before, after));
      if (stored.length > 0) {
        chained.push(...stored);
      } else if (!directedPairs.has(pairKey(before, after))) {
        const incident = soft.find((e) => e.from === after || e.to === after) as FlowEdge;
        chained.push({ ...incident, id: --derivedId, from: before, to: after, backward: false, derived: true });
      }
    }
  }
  return chained;
}

/**
 * Ranks the notes into columns by link direction.
 *
 * 1. Every link gets a direction (see orientEdge). Undirected links are reduced to a chain by
 *    date (see chainUndirected). Links that would close a cycle are kept in
 *    the drawing but flagged `backward` and ignored for ranking; directed links (follows,
 *    blocks, references) win over soft ones, then older links win.
 * 2. A note's column is the longest chain of earlier notes before it. Notes without an earlier
 *    note are pulled next to their first follow-up so their arrows stay short.
 * 3. Inside a column, notes are ordered by date, then by the average position of their
 *    neighbours (a few sweeps) to keep arrows from crossing.
 */
export function layoutLineage(nodes: LineageNodeLite[], edges: LineageEdgeLite[]): LineageLayout {
  const nodesById = new Map(nodes.map((n) => [n.id, n]));
  const flow: FlowEdge[] = [];
  for (const edge of edges) {
    if (edge.source === edge.target || !nodesById.has(edge.source) || !nodesById.has(edge.target)) continue;
    flow.push({ ...edge, ...orientEdge(edge, nodesById), backward: false });
  }

  const drawn = [...flow.filter((e) => !e.soft), ...chainUndirected(flow, nodesById)];

  // Accept edges one by one unless they close a cycle.
  const successors = new Map<number, number[]>();
  const reaches = (start: number, goal: number): boolean => {
    const seen = new Set<number>([start]);
    const stack = [start];
    while (stack.length) {
      const current = stack.pop() as number;
      if (current === goal) return true;
      for (const next of successors.get(current) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    return false;
  };
  const accepted: FlowEdge[] = [];
  const ordered = [...drawn].sort((a, b) => Number(a.soft) - Number(b.soft) || a.id - b.id);
  for (const edge of ordered) {
    if (reaches(edge.to, edge.from)) {
      edge.backward = true;
      continue;
    }
    successors.set(edge.from, [...(successors.get(edge.from) ?? []), edge.to]);
    accepted.push(edge);
  }

  // Longest-path ranking with Kahn's algorithm.
  const preds = new Map<number, number[]>();
  const indegree = new Map<number, number>(nodes.map((n) => [n.id, 0]));
  for (const edge of accepted) {
    preds.set(edge.to, [...(preds.get(edge.to) ?? []), edge.from]);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }
  const rank = new Map<number, number>();
  const queue = nodes.filter((n) => indegree.get(n.id) === 0).sort(compareNodes).map((n) => n.id);
  const topological: number[] = [];
  while (queue.length) {
    const id = queue.shift() as number;
    topological.push(id);
    rank.set(id, Math.max(0, ...(preds.get(id) ?? []).map((p) => (rank.get(p) ?? 0) + 1)));
    for (const next of successors.get(id) ?? []) {
      indegree.set(next, (indegree.get(next) ?? 1) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  // Pull notes without an earlier note next to their first follow-up.
  for (const id of [...topological].reverse()) {
    if ((preds.get(id) ?? []).length > 0) continue;
    const followUps = (successors.get(id) ?? []).map((s) => rank.get(s) ?? 1);
    if (followUps.length > 0) rank.set(id, Math.min(...followUps) - 1);
  }

  const columnCount = nodes.length === 0 ? 0 : Math.max(0, ...rank.values()) + 1;
  const columns: number[][] = Array.from({ length: columnCount }, () => [] as number[]);
  for (const node of [...nodes].sort(compareNodes)) columns[rank.get(node.id) ?? 0].push(node.id);

  // Barycentre sweeps to reduce crossings.
  const neighbours = (id: number, towards: 'left' | 'right') =>
    accepted.filter((e) => (towards === 'left' ? e.to === id : e.from === id)).map((e) => (towards === 'left' ? e.from : e.to));
  const positionOf = () => {
    const pos = new Map<number, number>();
    columns.forEach((col) => col.forEach((id, i) => pos.set(id, i)));
    return pos;
  };
  const sweep = (column: number, towards: 'left' | 'right') => {
    const pos = positionOf();
    const keyed = columns[column].map((id, index) => {
      const around = neighbours(id, towards);
      const barycentre = around.length ? around.reduce((sum, n) => sum + (pos.get(n) ?? 0), 0) / around.length : index;
      return { id, barycentre, index };
    });
    keyed.sort((a, b) => a.barycentre - b.barycentre || a.index - b.index);
    columns[column] = keyed.map((k) => k.id);
  };
  for (let round = 0; round < 3; round++) {
    for (let c = 1; c < columnCount; c++) sweep(c, 'left');
    for (let c = columnCount - 2; c >= 0; c--) sweep(c, 'right');
  }

  const columnOf = new Map<number, number>();
  columns.forEach((col, c) => col.forEach((id) => columnOf.set(id, c)));
  return { columns, columnOf, edges: flow, drawn };
}

// --------------------------------------------------------------------------- geometry

export interface PlaceOptions {
  cardWidth: number;
  cardHeight: number;
  /** Space between two columns (where the arrows run). */
  columnGap: number;
  /** Vertical space between two notes of a column. */
  rowGap: number;
  /** Extra height under a card for each of its timelines. */
  timelineHeight: number;
}

export interface PlacedNode {
  id: number;
  column: number;
  x: number;
  y: number;
  width: number;
  /** Card plus its timelines. */
  height: number;
  timelineCount: number;
}

export interface Placement {
  nodes: Map<number, PlacedNode>;
  width: number;
  height: number;
}

export const DEFAULT_PLACE_OPTIONS: PlaceOptions = {
  cardWidth: 260,
  cardHeight: 58,
  columnGap: 90,
  rowGap: 26,
  timelineHeight: 48,
};

/**
 * x,y of every card (top-left). Columns are centred vertically around y = 0 so a short column
 * lines up with the middle of a tall one; the box starts at x = 0.
 */
export function placeLineage(
  layout: LineageLayout,
  timelineCounts: Map<number, number>,
  options: PlaceOptions = DEFAULT_PLACE_OPTIONS,
): Placement {
  const nodes = new Map<number, PlacedNode>();
  const heights = layout.columns.map((col) =>
    col.reduce((sum, id) => sum + options.cardHeight + (timelineCounts.get(id) ?? 0) * options.timelineHeight, 0) +
    Math.max(col.length - 1, 0) * options.rowGap,
  );
  const tallest = Math.max(0, ...heights);
  layout.columns.forEach((col, column) => {
    let y = -heights[column] / 2;
    for (const id of col) {
      const count = timelineCounts.get(id) ?? 0;
      const height = options.cardHeight + count * options.timelineHeight;
      nodes.set(id, {
        id,
        column,
        x: column * (options.cardWidth + options.columnGap),
        y,
        width: options.cardWidth,
        height,
        timelineCount: count,
      });
      y += height + options.rowGap;
    }
  });
  const columns = layout.columns.length;
  return {
    nodes,
    width: columns === 0 ? 0 : columns * options.cardWidth + (columns - 1) * options.columnGap,
    height: tallest,
  };
}

export interface View {
  x: number;
  y: number;
  k: number;
}

export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 2.5;

export const clampZoom = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** Zoom by `factor` keeping the point under the cursor (px inside the viewport) fixed. */
export function zoomAt(view: View, factor: number, px: number, py: number): View {
  const k = clampZoom(view.k * factor);
  const ratio = k / view.k;
  return { k, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio };
}

/**
 * Initial view. The whole graph if it stays readable (zoom at least `minReadable`); otherwise
 * zoom `minReadable` and start at the left edge, vertically centred on `focus` (the open note),
 * so a big graph opens readable instead of as a tiny picture.
 */
export function initialView(
  box: { minX: number; minY: number; width: number; height: number },
  viewport: { width: number; height: number },
  focus: { x: number; y: number } | null,
  padding = 32,
  minReadable = 0.6,
): View {
  const availW = Math.max(viewport.width - 2 * padding, 1);
  const availH = Math.max(viewport.height - 2 * padding, 1);
  const fit = Math.min(availW / Math.max(box.width, 1), availH / Math.max(box.height, 1));
  if (fit >= minReadable) {
    const k = clampZoom(Math.min(fit, 1));
    return {
      k,
      x: (viewport.width - box.width * k) / 2 - box.minX * k,
      y: (viewport.height - box.height * k) / 2 - box.minY * k,
    };
  }
  const k = minReadable;
  const target = focus ?? { x: box.minX + box.width / 2, y: box.minY + box.height / 2 };
  return { k, x: viewport.width / 2 - target.x * k, y: viewport.height / 2 - target.y * k };
}

/** Shortens text to `max` characters with an ellipsis. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(max - 1, 1)).trimEnd()}…`;
}

export interface EdgeGeometry {
  /** SVG path data of the arrow. */
  d: string;
  /** Middle of the curve, where the label goes. */
  mid: { x: number; y: number };
  /** Where the line leaves the earlier card (the connector dot). */
  start: { x: number; y: number };
  /** Where the line enters the later card (the arrow head). */
  end: { x: number; y: number };
}

/** Vertical shift (px from the middle of the card side) of where an edge leaves and enters. */
export interface EdgePorts {
  fromDy: number;
  toDy: number;
}

const PORT_STEP = 10;
const PORT_SPAN = 36;

/**
 * Gives every line its own connection point on a card side, so lines of one card do not pile up
 * on one spot. Lines that share a side are spread around its middle, ordered by the height of
 * the note at the other end, so they do not cross each other next to the card.
 */
export function assignPorts(edges: FlowEdge[], placed: Map<number, PlacedNode>, cardHeight: number): Map<number, EdgePorts> {
  type End = { edge: FlowEdge; role: 'from' | 'to'; otherY: number };
  const sides = new Map<string, End[]>();
  const add = (nodeId: number, side: 'left' | 'right', end: End) => {
    const key = `${nodeId}:${side}`;
    sides.set(key, [...(sides.get(key) ?? []), end]);
  };
  for (const edge of edges) {
    const from = placed.get(edge.from);
    const to = placed.get(edge.to);
    if (!from || !to) continue;
    const forward = to.column > from.column;
    add(edge.from, 'right', { edge, role: 'from', otherY: to.y + cardHeight / 2 });
    add(edge.to, forward ? 'left' : 'right', { edge, role: 'to', otherY: from.y + cardHeight / 2 });
  }
  const ports = new Map<number, EdgePorts>();
  for (const ends of sides.values()) {
    ends.sort((a, b) => a.otherY - b.otherY || a.edge.id - b.edge.id);
    const step = ends.length > 1 ? Math.min(PORT_STEP, PORT_SPAN / (ends.length - 1)) : 0;
    ends.forEach((end, i) => {
      const dy = (i - (ends.length - 1) / 2) * step;
      const current = ports.get(end.edge.id) ?? { fromDy: 0, toDy: 0 };
      ports.set(end.edge.id, end.role === 'from' ? { ...current, fromDy: dy } : { ...current, toDy: dy });
    });
  }
  return ports;
}

/**
 * Curve from the right side of the earlier card to the left side of the later one. A backward
 * link (to the same column or further left) leaves and enters on the right side and bulges out.
 * `ports` moves the two end points up or down along the card sides (see assignPorts).
 */
export function edgeGeometry(from: PlacedNode, to: PlacedNode, cardHeight: number, ports?: EdgePorts): EdgeGeometry {
  const y1 = from.y + cardHeight / 2 + (ports?.fromDy ?? 0);
  const y2 = to.y + cardHeight / 2 + (ports?.toDy ?? 0);
  const x1 = from.x + from.width;
  let x2: number;
  let c1x: number;
  let c2x: number;
  if (to.column > from.column) {
    x2 = to.x;
    const dx = Math.max(40, (x2 - x1) / 2);
    c1x = x1 + dx;
    c2x = x2 - dx;
  } else {
    x2 = to.x + to.width;
    const bulge = 60 + Math.abs(y2 - y1) / 4 + Math.max(from.x - to.x, 0) / 2;
    c1x = x1 + bulge;
    c2x = x2 + bulge;
  }
  return {
    d: `M${x1},${y1} C${c1x},${y1} ${c2x},${y2} ${x2},${y2}`,
    mid: { x: (x1 + 3 * c1x + 3 * c2x + x2) / 8, y: (y1 + 3 * y1 + 3 * y2 + y2) / 8 },
    start: { x: x1, y: y1 },
    end: { x: x2, y: y2 },
  };
}

/** "Pia Owner" -> "Pia"; empty when there is no owner. */
export function firstName(name: string | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

/** Short status for the timeline row. */
export function statusShort(status: string): string {
  switch (status) {
    case 'in_progress': return 'In progress';
    case 'completed': return 'Completed';
    case 'cancelled': return 'Cancelled';
    default: return 'Open';
  }
}
