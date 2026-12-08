/**
 * Statistics insights: pure helpers for the Trending, Weekly and Runtime views (no React, easy to test).
 */

export type TrendState = 'new' | 'rising' | 'steady' | 'cooling' | 'quiet';

export const STATE_META: Record<TrendState, { label: string; tone: 'up' | 'down' | 'flat' | 'new'; hint: string }> = {
  new: { label: 'New', tone: 'new', hint: 'Not seen in the window before' },
  rising: { label: 'Rising', tone: 'up', hint: 'At least 25% more than the window before' },
  steady: { label: 'Steady', tone: 'flat', hint: 'About the same as the window before' },
  cooling: { label: 'Cooling', tone: 'down', hint: 'At least 25% less than the window before' },
  quiet: { label: 'Quiet', tone: 'down', hint: 'Nothing in the recent window' },
};

/** Heat level 0 to 5: 0 is empty, then five equal steps up to `max`. */
export function heatLevel(count: number, max: number): number {
  if (!count || count <= 0 || max <= 0) return 0;
  return Math.min(5, Math.max(1, Math.ceil((count / max) * 5)));
}

/**
 * A smooth SVG path through the points (Catmull-Rom turned into cubic curves). A `null` point breaks the
 * line, so weeks without data leave a gap instead of a false zero.
 */
export function smoothPath(points: Array<[number, number] | null>, tension = 0.5): string {
  const runs: Array<Array<[number, number]>> = [];
  let run: Array<[number, number]> = [];
  for (const p of points) {
    if (p) run.push(p);
    else if (run.length) { runs.push(run); run = []; }
  }
  if (run.length) runs.push(run);
  const f = (n: number) => n.toFixed(1);
  return runs.map((r) => {
    if (r.length === 1) return `M${f(r[0][0])},${f(r[0][1])}`;
    let d = `M${f(r[0][0])},${f(r[0][1])}`;
    for (let i = 0; i < r.length - 1; i++) {
      const p0 = r[i - 1] ?? r[i];
      const p1 = r[i];
      const p2 = r[i + 1];
      const p3 = r[i + 2] ?? p2;
      const k = tension / 3; // 0.5 is the classic Catmull-Rom (a sixth of the span)
      const c1: [number, number] = [p1[0] + (p2[0] - p0[0]) * k, p1[1] + (p2[1] - p0[1]) * k];
      const c2: [number, number] = [p2[0] - (p3[0] - p1[0]) * k, p2[1] - (p3[1] - p1[1]) * k];
      d += ` C${f(c1[0])},${f(c1[1])} ${f(c2[0])},${f(c2[1])} ${f(p2[0])},${f(p2[1])}`;
    }
    return d;
  }).join(' ');
}

/** "under a day", "1 day", "6 days", "12.5 days": how long something took. */
export function formatDays(days: number | null | undefined): string {
  if (days === null || days === undefined) return 'n/a';
  if (days < 1) return 'under a day';
  const v = days < 10 ? Math.round(days * 10) / 10 : Math.round(days);
  return `${v} ${v === 1 ? 'day' : 'days'}`;
}

/** Short change text for a trend row: "new", "+3", "-2", "0". */
export function deltaText(recent: number, previous: number): string {
  if (previous === 0 && recent > 0) return 'new';
  const d = recent - previous;
  return d > 0 ? `+${d}` : String(d);
}

export interface GanttInput {
  created: string | null;
  due: string | null;
  completed: string | null;
}

export interface GanttBar {
  /** Left edge and width of the bar in percent of the track. */
  left: number;
  width: number;
  /** Due marker position in percent, or null. */
  due: number | null;
  /** Where the bar ends past the due date (overdue part), in percent of the track, or null. */
  lateFrom: number | null;
}

const DAY = 86400000;
const toMs = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

/** Lay the rows out on one shared time axis. Returns the bars, the "today" position and the axis range. */
export function ganttLayout(rows: GanttInput[], todayIso: string): { bars: GanttBar[]; today: number; from: string; to: string; ticks: Array<{ at: number; label: string }> } {
  const today = toMs(todayIso);
  let min = today;
  let max = today;
  for (const r of rows) {
    for (const v of [r.created, r.due, r.completed]) {
      if (!v) continue;
      const t = toMs(v);
      if (t < min) min = t;
      if (t > max) max = t;
    }
  }
  const pad = Math.max(1, Math.round((max - min) / DAY * 0.03)) * DAY;
  const start = min - pad;
  const end = max + pad;
  const span = Math.max(end - start, DAY);
  const pct = (t: number) => Math.min(100, Math.max(0, ((t - start) / span) * 100));
  const bars = rows.map((r) => {
    const from = r.created ? toMs(r.created) : today;
    const to = r.completed ? toMs(r.completed) : today;
    const left = pct(from);
    const width = Math.max(0.8, pct(Math.max(to, from)) - left);
    const due = r.due ? pct(toMs(r.due)) : null;
    const lateFrom = r.due && toMs(r.due) < Math.max(to, from) && !r.completed ? pct(toMs(r.due)) : null;
    return { left, width, due, lateFrom };
  });
  const ticks: Array<{ at: number; label: string }> = [];
  const steps = 4;
  for (let i = 0; i <= steps; i++) {
    const t = start + (span * i) / steps;
    const d = new Date(t);
    ticks.push({ at: (i / steps) * 100, label: `${String(d.getUTCDate()).padStart(2, '0')}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.` });
  }
  return { bars, today: pct(today), from: new Date(start).toISOString().slice(0, 10), to: new Date(end).toISOString().slice(0, 10), ticks };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Month labels for the calendar columns: index of the first week column of each month. */
export function monthMarks(days: Array<{ date: string }>): Array<{ col: number; label: string }> {
  if (!days.length) return [];
  const first = new Date(`${days[0].date}T00:00:00Z`);
  const lead = (first.getUTCDay() + 6) % 7; // Monday = 0: empty cells before the first day
  const marks: Array<{ col: number; label: string }> = [];
  let last = -1;
  days.forEach((d, i) => {
    const dt = new Date(`${d.date}T00:00:00Z`);
    const m = dt.getUTCMonth();
    const col = Math.floor((i + lead) / 7);
    if (m !== last && (dt.getUTCDate() <= 7 || marks.length === 0)) {
      last = m;
      if (!marks.length || col - marks[marks.length - 1].col >= 2) {
        marks.push({ col, label: MONTHS[m] });
      }
    }
  });
  return marks;
}
