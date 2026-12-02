import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLACE_OPTIONS,
  assignPorts,
  computeTimeline,
  dotX,
  edgeGeometry,
  firstName,
  flowLabel,
  initialView,
  layoutLineage,
  limitList,
  linkColor,
  orientEdge,
  placeLineage,
  relationFor,
  remainingLabel,
  statusShort,
  timelineActivitiesByNote,
  toDayNumber,
  truncate,
  zoomAt,
} from './lineage';

// A fixed "now" in local time: Wed 7 Oct 2026, early afternoon.
const NOW = new Date(2026, 9, 7, 14, 30);
// Noon on a local calendar day as an ISO instant, so the tests give the same result in every time zone.
const at = (month: number, day: number) => new Date(2026, month - 1, day, 12).toISOString();

describe('toDayNumber', () => {
  it('reads date-only values as that calendar day, whatever the time zone', () => {
    expect(toDayNumber('2026-10-08')! - toDayNumber('2026-10-07')!).toBe(1);
    expect(toDayNumber('2026-03-29')! - toDayNumber('2026-03-28')!).toBe(1); // DST change in Europe
    expect(toDayNumber('2026-10-07')).toBe(toDayNumber(NOW));
  });

  it('reads date-times and tolerates missing values', () => {
    expect(toDayNumber(at(10, 7))).toBe(toDayNumber('2026-10-07'));
    // No offset (the backend stores UTC without writing it) is read as UTC, shown as the local day.
    const utcNoon = new Date(Date.UTC(2026, 9, 7, 12));
    expect(toDayNumber('2026-10-07T12:00:00')).toBe(toDayNumber(utcNoon));
    expect(toDayNumber('2026-10-07 12:00:00')).toBe(toDayNumber(utcNoon));
    expect(toDayNumber(null)).toBeNull();
    expect(toDayNumber(undefined)).toBeNull();
    expect(toDayNumber('')).toBeNull();
    expect(toDayNumber('not a date')).toBeNull();
  });
});

describe('remainingLabel', () => {
  it('words the remaining time', () => {
    expect(remainingLabel(3)).toBe('3 days left');
    expect(remainingLabel(1)).toBe('1 day left');
    expect(remainingLabel(0)).toBe('Due today');
    expect(remainingLabel(-1)).toBe('1 day overdue');
    expect(remainingLabel(-2)).toBe('2 days overdue');
  });
});

describe('computeTimeline', () => {
  it('has no line without a due date', () => {
    expect(computeTimeline({ noteDate: '2026-10-01', dueDate: null, status: 'open', now: NOW })).toBeNull();
    expect(computeTimeline({ noteDate: '2026-10-01', dueDate: undefined, status: 'open', now: NOW })).toBeNull();
    expect(computeTimeline({ noteDate: '2026-10-01', dueDate: 'garbage', status: 'open', now: NOW })).toBeNull();
  });

  it('puts the dot at the share of elapsed time (10 days line, 7 elapsed, 3 left)', () => {
    const t = computeTimeline({ noteDate: at(9, 30), dueDate: '2026-10-10', status: 'open', now: NOW })!;
    expect(t.totalDays).toBe(10);
    expect(t.daysLeft).toBe(3);
    expect(t.ratio).toBeCloseTo(0.7);
    expect(t.label).toBe('3 days left');
    expect(t.state).toBe('upcoming');
    expect(t.degenerate).toBe(false);
  });

  it('moves the dot closer to the activity as the deadline approaches', () => {
    const at = (day: number) =>
      computeTimeline({ noteDate: '2026-10-01', dueDate: '2026-10-11', status: 'open', now: new Date(2026, 9, day, 9) })!.ratio;
    expect(at(1)).toBe(0);
    expect(at(4)).toBeLessThan(at(7));
    expect(at(7)).toBeLessThan(at(10));
    expect(at(11)).toBe(1);
  });

  it('flags the last days as soon, the due day as due today and later days as overdue with the dot at the end', () => {
    const base = { noteDate: '2026-10-01', status: 'in_progress', now: NOW };
    expect(computeTimeline({ ...base, dueDate: '2026-10-09' })!.state).toBe('soon');
    expect(computeTimeline({ ...base, dueDate: '2026-10-08' })!.label).toBe('1 day left');
    const today = computeTimeline({ ...base, dueDate: '2026-10-07' })!;
    expect(today.state).toBe('due-today');
    expect(today.label).toBe('Due today');
    expect(today.ratio).toBe(1);
    const late = computeTimeline({ ...base, dueDate: '2026-10-05' })!;
    expect(late.state).toBe('overdue');
    expect(late.label).toBe('2 days overdue');
    expect(late.ratio).toBe(1); // clamped, never past the end
    expect(late.daysLeft).toBe(-2);
  });

  it('keeps the dot at the start when the note is newer than today (future-dated note)', () => {
    const t = computeTimeline({ noteDate: '2026-10-20', dueDate: '2026-10-30', status: 'open', now: NOW })!;
    expect(t.ratio).toBe(0);
  });

  it('handles a due date on the same day as the note', () => {
    const future = computeTimeline({ noteDate: '2026-10-07', dueDate: '2026-10-07', status: 'open', now: new Date(2026, 9, 7, 8) })!;
    expect(future.degenerate).toBe(true);
    expect(future.totalDays).toBe(0);
    expect(future.ratio).toBe(1);
    expect(future.state).toBe('due-today');
    const before = computeTimeline({ noteDate: '2026-10-09', dueDate: '2026-10-09', status: 'open', now: NOW })!;
    expect(before.ratio).toBe(0);
    expect(before.label).toBe('2 days left');
  });

  it('handles a due date before the note date without a negative line', () => {
    const t = computeTimeline({ noteDate: '2026-10-05', dueDate: '2026-10-02', status: 'open', now: NOW })!;
    expect(t.degenerate).toBe(true);
    expect(t.totalDays).toBe(0);
    expect(t.ratio).toBe(1);
    expect(t.state).toBe('overdue');
    expect(t.label).toBe('5 days overdue');
  });

  it('falls back to a line starting today when the note date is unknown', () => {
    const t = computeTimeline({ noteDate: null, dueDate: '2026-10-10', status: 'open', now: NOW })!;
    expect(t.ratio).toBe(0);
    expect(t.label).toBe('3 days left');
  });

  it('shows completed activities in the done state at the completion point', () => {
    const early = computeTimeline({
      noteDate: '2026-10-01', dueDate: '2026-10-11', status: 'completed', completedAt: at(10, 6), now: NOW,
    })!;
    expect(early.state).toBe('done');
    expect(early.ratio).toBeCloseTo(0.5);
    expect(early.label).toBe('Done 5 days early');
    const onTime = computeTimeline({
      noteDate: '2026-10-01', dueDate: '2026-10-11', status: 'completed', completedAt: at(10, 11), now: NOW,
    })!;
    expect(onTime.ratio).toBe(1);
    expect(onTime.label).toBe('Done on time');
    const late = computeTimeline({
      noteDate: '2026-10-01', dueDate: '2026-10-05', status: 'completed', completedAt: at(10, 7), now: NOW,
    })!;
    expect(late.ratio).toBe(1);
    expect(late.label).toBe('Done 2 days late');
    const unknown = computeTimeline({ noteDate: '2026-10-01', dueDate: '2026-10-03', status: 'completed', now: NOW })!;
    expect(unknown.ratio).toBe(1);
    expect(unknown.label).toBe('Done');
    expect(unknown.state).toBe('done'); // finished work is never "overdue"
  });

  it('marks cancelled activities and keeps them off the overdue warning', () => {
    const t = computeTimeline({ noteDate: '2026-10-01', dueDate: '2026-10-03', status: 'cancelled', now: NOW })!;
    expect(t.state).toBe('cancelled');
    expect(t.label).toBe('Cancelled');
  });
});

describe('dotX', () => {
  it('places the dot between the note end and the activity end', () => {
    expect(dotX(0, 10, 110)).toBe(10);
    expect(dotX(0.25, 10, 110)).toBe(35);
    expect(dotX(1, 10, 110)).toBe(110);
    expect(dotX(1.7, 10, 110)).toBe(110);
    expect(dotX(-1, 10, 110)).toBe(10);
  });
});

describe('timelineActivitiesByNote', () => {
  const act = (id: number, due: string | null, notes: number[]) => ({
    id, title: `A${id}`, status: 'open', due_date: due, completed_at: null, note_ids: notes, owners: [],
  });
  it('groups dated activities under each linked note, soonest first, and skips undated ones', () => {
    const map = timelineActivitiesByNote([
      act(1, '2026-10-20', [1, 2]),
      act(2, '2026-10-10', [1]),
      act(3, null, [1]),
      act(4, 'bad', [2]),
      act(5, '2026-10-10', [1]),
    ]);
    expect(map.get(1)!.map((a) => a.id)).toEqual([2, 5, 1]);
    expect(map.get(2)!.map((a) => a.id)).toEqual([1]);
    expect(map.has(3)).toBe(false);
  });
  it('limits lists', () => {
    expect(limitList([1, 2, 3, 4, 5], 3)).toEqual({ shown: [1, 2, 3], hidden: 2 });
    expect(limitList([1], 3)).toEqual({ shown: [1], hidden: 0 });
  });
});

describe('link types', () => {
  it('colours and words every link type', () => {
    expect(linkColor('follows')).toBe('var(--color-success)');
    expect(linkColor('blocks')).toBe('var(--color-error)');
    expect(linkColor('unknown')).toBe(linkColor('related'));
    expect(flowLabel('follows')).toBe('Followed by');
    expect(flowLabel('blocks')).toBe('Blocks');
    expect(flowLabel('references')).toBe('Referenced by');
    expect(relationFor('follows', true)).toBe('Followed by');
    expect(relationFor('follows', false)).toBe('Follows');
    expect(relationFor('blocks', false)).toBe('Blocked by');
    expect(relationFor('references', false)).toBe('References');
    expect(relationFor('related', false)).toBe('Related');
  });
});

const node = (id: number, created: string) => ({ id, created_at: created });
const edge = (id: number, source: number, target: number, link_type = 'follows') => ({ id, source, target, link_type });

describe('orientEdge', () => {
  const nodes = new Map([node(1, '2026-01-01'), node(2, '2026-02-01')].map((n) => [n.id, n]));
  it('follows goes source to target; blocks and references go from the target to the source', () => {
    expect(orientEdge(edge(1, 2, 1, 'follows'), nodes)).toMatchObject({ from: 2, to: 1, soft: false });
    expect(orientEdge(edge(1, 2, 1, 'blocks'), nodes)).toMatchObject({ from: 1, to: 2, soft: false });
    expect(orientEdge(edge(1, 2, 1, 'references'), nodes)).toMatchObject({ from: 1, to: 2, soft: false });
  });
  it('orders related and duplicate links by note date', () => {
    expect(orientEdge(edge(1, 2, 1, 'related'), nodes)).toMatchObject({ from: 1, to: 2, soft: true });
    expect(orientEdge(edge(1, 1, 2, 'duplicate'), nodes)).toMatchObject({ from: 1, to: 2, soft: true });
  });
});

describe('layoutLineage', () => {
  it('lays a chain out from left to right in link direction', () => {
    const layout = layoutLineage(
      [node(3, '2026-03-01'), node(1, '2026-01-01'), node(2, '2026-02-01')],
      [edge(1, 1, 2), edge(2, 2, 3)],
    );
    expect(layout.columns).toEqual([[1], [2], [3]]);
    expect(layout.columnOf.get(3)).toBe(2);
  });

  it('puts the blocker left of the blocked note and the referenced note left of the referencing one', () => {
    const blocked = layoutLineage([node(1, '2026-01-01'), node(2, '2026-02-01')], [edge(1, 2, 1, 'blocks')]);
    // stored: note 2 is blocked by note 1 -> blocker (1) is the origin
    expect(blocked.columns).toEqual([[1], [2]]);
    const flipped = layoutLineage([node(1, '2026-01-01'), node(2, '2026-02-01')], [edge(1, 1, 2, 'blocks')]);
    expect(flipped.columns).toEqual([[2], [1]]);
    const ref = layoutLineage([node(1, '2026-01-01'), node(2, '2026-02-01')], [edge(1, 1, 2, 'references')]);
    expect(ref.columns).toEqual([[2], [1]]);
  });

  it('uses the longest chain for the column and lines branches up', () => {
    const layout = layoutLineage(
      [node(1, '2026-01-01'), node(2, '2026-01-02'), node(3, '2026-01-03'), node(4, '2026-01-04')],
      [edge(1, 1, 2), edge(2, 2, 3), edge(3, 1, 3), edge(4, 1, 4)],
    );
    expect(layout.columnOf.get(3)).toBe(2);
    expect(layout.columnOf.get(4)).toBe(1);
  });

  it('pulls an origin without predecessors next to its first follow-up', () => {
    const layout = layoutLineage(
      [node(1, '2026-01-01'), node(2, '2026-01-02'), node(3, '2026-01-03'), node(4, '2026-01-04')],
      [edge(1, 1, 2), edge(2, 2, 3), edge(3, 3, 4), edge(4, 5, 4)],
    ).columnOf;
    expect(layout.get(4)).toBe(3);
  });

  it('orders related notes by date and keeps cycles from breaking the ranking', () => {
    const related = layoutLineage([node(1, '2026-05-01'), node(2, '2026-01-01')], [edge(1, 1, 2, 'related')]);
    expect(related.columns).toEqual([[2], [1]]);

    const cyclic = layoutLineage(
      [node(1, '2026-01-01'), node(2, '2026-01-02'), node(3, '2026-01-03')],
      [edge(1, 1, 2), edge(2, 2, 3), edge(3, 3, 1)],
    );
    expect(cyclic.columns.flat().sort()).toEqual([1, 2, 3]);
    expect(cyclic.edges.filter((e) => e.backward).map((e) => e.id)).toEqual([3]);
    expect(cyclic.columns).toEqual([[1], [2], [3]]);
  });

  it('prefers directed links over date-ordered ones when they disagree', () => {
    // note 2 is older than note 1, but 1 -follows-> 2, and the related link would say 2 -> 1.
    const layout = layoutLineage(
      [node(1, '2026-05-01'), node(2, '2026-01-01')],
      [edge(1, 1, 2, 'follows'), edge(2, 1, 2, 'related')],
    );
    expect(layout.columns).toEqual([[1], [2]]);
    expect(layout.edges.find((e) => e.id === 2)!.backward).toBe(true);
  });

  it('ignores self links and links to unknown notes, and handles an empty graph', () => {
    const layout = layoutLineage([node(1, '2026-01-01')], [edge(1, 1, 1), edge(2, 1, 99)]);
    expect(layout.columns).toEqual([[1]]);
    expect(layout.edges).toHaveLength(0);
    expect(layoutLineage([], []).columns).toEqual([]);
  });

  it('orders a column to keep arrows from crossing', () => {
    const layout = layoutLineage(
      [node(1, '2026-01-01'), node(2, '2026-01-02'), node(3, '2026-01-03'), node(4, '2026-01-04')],
      // 3 (newer) is fed by 1, 4 is fed by 2, but by date 3 comes before 4 and 1 before 2: no crossing needed.
      [edge(1, 1, 4), edge(2, 2, 3)],
    );
    const col1 = layout.columns[1];
    const col0 = layout.columns[0];
    // the follow-up of the first origin sits on the same side as that origin
    expect(col1.indexOf(4) < col1.indexOf(3)).toBe(col0.indexOf(1) < col0.indexOf(2));
  });

  it('chains related notes by date instead of drawing a star around the open note', () => {
    // note 5 (newest) is related to four older notes: stored as a star, drawn as a chain.
    const nodes = [node(5, '2026-06-24'), node(1, '2026-02-02'), node(2, '2026-03-05'), node(3, '2026-04-07'), node(4, '2026-05-19')];
    const layout = layoutLineage(nodes, [edge(1, 5, 1, 'related'), edge(2, 5, 2, 'related'), edge(3, 5, 3, 'related'), edge(4, 5, 4, 'related')]);
    expect(layout.columns).toEqual([[1], [2], [3], [4], [5]]);
    expect(layout.drawn.map((e) => [e.from, e.to])).toEqual([[1, 2], [2, 3], [3, 4], [4, 5]]);
    // only the link between 4 and 5 is stored; the others are derived
    expect(layout.drawn.map((e) => Boolean(e.derived))).toEqual([true, true, true, false]);
    expect(layout.drawn.filter((e) => e.derived).every((e) => e.id < 0)).toBe(true);
    // the stored links stay available for the details panel
    expect(layout.edges).toHaveLength(4);
  });

  it('keeps a stored link between neighbours and skips a pair a directed link already joins', () => {
    const nodes = [node(1, '2026-01-01'), node(2, '2026-02-01'), node(3, '2026-03-01')];
    const layout = layoutLineage(nodes, [edge(1, 1, 2, 'related'), edge(2, 3, 2, 'related'), edge(3, 1, 2, 'follows')]);
    // 1-2: the directed follows link already joins them, but the stored related link between them is kept as is
    expect(layout.drawn.filter((e) => e.from === 1 && e.to === 2).map((e) => e.id).sort()).toEqual([1, 3]);
    const solo = layoutLineage(nodes.slice(0, 3), [edge(1, 1, 3, 'related'), edge(2, 3, 2, 'related'), edge(3, 1, 2, 'follows')]);
    // 1 and 2 are neighbours in date order and joined by follows only: no derived line between them
    expect(solo.drawn.some((e) => e.derived && e.from === 1 && e.to === 2)).toBe(false);
  });

  it('leaves directed links as they are', () => {
    const layout = layoutLineage([node(1, '2026-01-01'), node(2, '2026-02-01'), node(3, '2026-03-01')], [edge(1, 1, 2, 'follows'), edge(2, 1, 3, 'follows')]);
    expect(layout.drawn.map((e) => [e.from, e.to])).toEqual([[1, 2], [1, 3]]);
    expect(layout.drawn.some((e) => e.derived)).toBe(false);
  });

  it('handles many notes quickly', () => {
    const nodes = Array.from({ length: 150 }, (_, i) => node(i + 1, `2026-01-${String((i % 28) + 1).padStart(2, '0')}`));
    const edges = nodes.slice(1).map((n, i) => edge(i + 1, Math.floor(i / 2) + 1, n.id));
    const layout = layoutLineage(nodes, edges);
    expect(layout.columns.flat()).toHaveLength(150);
  });
});

describe('placeLineage', () => {
  const o = DEFAULT_PLACE_OPTIONS;
  it('places columns left to right and makes room for timelines', () => {
    const layout = layoutLineage([node(1, '2026-01-01'), node(2, '2026-01-02'), node(3, '2026-01-03')], [edge(1, 1, 2), edge(2, 1, 3)]);
    const placed = placeLineage(layout, new Map([[2, 2]]));
    expect(placed.nodes.get(1)!.x).toBe(0);
    expect(placed.nodes.get(2)!.x).toBe(o.cardWidth + o.columnGap);
    expect(placed.nodes.get(2)!.height).toBe(o.cardHeight + 2 * o.timelineHeight);
    const [a, b] = layout.columns[1].map((id) => placed.nodes.get(id)!);
    expect(b.y).toBeGreaterThanOrEqual(a.y + a.height + o.rowGap);
    expect(placed.width).toBe(2 * o.cardWidth + o.columnGap);
    expect(placed.height).toBeGreaterThan(o.cardHeight);
  });

  it('centres shorter columns around the vertical middle', () => {
    const layout = layoutLineage([node(1, '2026-01-01'), node(2, '2026-01-02'), node(3, '2026-01-03')], [edge(1, 1, 2), edge(2, 1, 3)]);
    const placed = placeLineage(layout, new Map());
    const origin = placed.nodes.get(1)!;
    expect(origin.y + origin.height / 2).toBeCloseTo(0);
  });

  it('copes with an empty layout', () => {
    expect(placeLineage(layoutLineage([], []), new Map())).toMatchObject({ width: 0, height: 0 });
  });
});

describe('view helpers', () => {
  it('fits a small graph and starts big graphs readable at the open note', () => {
    const small = initialView({ minX: 0, minY: -50, width: 400, height: 100 }, { width: 800, height: 600 }, null);
    expect(small.k).toBe(1);
    expect(small.x).toBe(200);
    const big = initialView({ minX: 0, minY: -500, width: 4000, height: 1000 }, { width: 800, height: 600 }, { x: 100, y: 0 });
    expect(big.k).toBe(0.6);
    expect(big.x).toBeCloseTo(400 - 60);
    expect(big.y).toBeCloseTo(300);
  });

  it('zooms around the cursor and within limits', () => {
    const start = { x: 0, y: 0, k: 1 };
    const zoomed = zoomAt(start, 2, 100, 50);
    expect(zoomed.k).toBe(2);
    // the world point under the cursor stays under the cursor
    expect((100 - zoomed.x) / zoomed.k).toBeCloseTo(100);
    expect(zoomAt(start, 100, 0, 0).k).toBe(2.5);
    expect(zoomAt(start, 0.001, 0, 0).k).toBe(0.2);
  });

  it('truncates long titles', () => {
    expect(truncate('short', 10)).toBe('short');
    expect(truncate('a very long title indeed', 10)).toBe('a very lo…');
  });
});

describe('edgeGeometry', () => {
  const placed = (id: number, column: number, y: number) => ({
    id, column, x: column * 320, y, width: 224, height: 58, timelineCount: 0,
  });
  it('runs from the right of the earlier card to the left of the later one', () => {
    const g = edgeGeometry(placed(1, 0, 0), placed(2, 1, 100), 58);
    expect(g.d.startsWith('M224,29 ')).toBe(true);
    expect(g.d.endsWith(' 320,129')).toBe(true);
    expect(g.mid.x).toBeGreaterThan(224);
    expect(g.mid.x).toBeLessThan(320);
    expect(g.mid.y).toBeCloseTo(79);
  });
  it('loops around the right side for backward links', () => {
    const g = edgeGeometry(placed(1, 1, 0), placed(2, 0, 100), 58);
    expect(g.d.startsWith('M544,29 ')).toBe(true);
    expect(g.d.endsWith(' 224,129')).toBe(true);
    expect(g.mid.x).toBeGreaterThan(224);
  });
});

describe('assignPorts', () => {
  const placed = (id: number, column: number, y: number) => ({
    id, column, x: column * 320, y, width: 224, height: 58, timelineCount: 0,
  });
  const flow = (id: number, from: number, to: number) => ({ id, source: from, target: to, link_type: 'follows', from, to, soft: false, backward: false });

  it('keeps a single line on the middle of the card side', () => {
    const ports = assignPorts([flow(1, 1, 2)], new Map([[1, placed(1, 0, 0)], [2, placed(2, 1, 100)]]), 58);
    expect(ports.get(1)).toEqual({ fromDy: 0, toDy: 0 });
  });

  it('spreads lines that share a card side, ordered by the height of the other end', () => {
    const nodes = new Map([[1, placed(1, 0, 0)], [2, placed(2, 1, -200)], [3, placed(3, 1, 0)], [4, placed(4, 1, 200)]]);
    const ports = assignPorts([flow(1, 1, 4), flow(2, 1, 2), flow(3, 1, 3)], nodes, 58);
    const dy = (id: number) => ports.get(id)!.fromDy;
    expect(dy(2)).toBeLessThan(dy(3));
    expect(dy(3)).toBeLessThan(dy(1));
    expect(dy(3)).toBeCloseTo(0);
    expect(Math.abs(dy(1))).toBeLessThanOrEqual(18);
    // each of the three follow-ups has the line to itself on its own left side
    expect([1, 2, 3].every((id) => ports.get(id)!.toDy === 0)).toBe(true);
  });

  it('moves the end points of the curve', () => {
    const g = edgeGeometry(placed(1, 0, 0), placed(2, 1, 100), 58, { fromDy: -10, toDy: 6 });
    expect(g.start).toEqual({ x: 224, y: 19 });
    expect(g.end).toEqual({ x: 320, y: 135 });
    expect(g.d.startsWith('M224,19 ')).toBe(true);
  });
});

describe('timeline row text', () => {
  it('shortens owner and status', () => {
    expect(firstName('Pia Owner')).toBe('Pia');
    expect(firstName('  ')).toBe('');
    expect(firstName(undefined)).toBe('');
    expect(statusShort('in_progress')).toBe('In progress');
    expect(statusShort('open')).toBe('Open');
    expect(statusShort('weird')).toBe('Open');
  });
});
