// Outlook-style date groups for the notes list ("Today", "Yesterday", "This week" ...).
// Weeks start on Monday; days are counted in Europe/Berlin like everywhere else in the app.

export type DateBucketKey =
  | 'today' | 'yesterday' | 'this-week' | 'last-week' | 'this-month' | 'last-month' | 'this-year' | `y${number}`;

const FIXED_LABELS: Record<string, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  'this-week': 'This week',
  'last-week': 'Last week',
  'this-month': 'This month',
  'last-month': 'Last month',
  'this-year': 'Earlier this year',
};

export function bucketLabel(key: string): string {
  return FIXED_LABELS[key] ?? key.slice(1);
}

/** Backend timestamps are UTC and may lack a timezone suffix. */
function parse(value: string): number | null {
  const hasTimezone = /[zZ]|[+\-]\d{2}:?\d{2}$/.test(value);
  const t = new Date(hasTimezone ? value : `${value.replace(' ', 'T')}Z`).getTime();
  return Number.isNaN(t) ? null : t;
}

const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Calendar day in Berlin as {y, m (1-12), d} plus a day number for date arithmetic. */
function dayParts(ms: number) {
  const [y, m, d] = fmt.format(new Date(ms)).split('-').map(Number);
  return { y, m, d, n: Math.floor(Date.UTC(y, m - 1, d) / 86400000) };
}

/** Which group a date belongs to, relative to `now`. Future dates count as Today. Null for unparsable dates. */
export function dateBucket(value: string | null | undefined, now: number = Date.now()): DateBucketKey | null {
  const t = value ? parse(value) : null;
  if (t === null) return null;
  const a = dayParts(t);
  const b = dayParts(now);
  const age = b.n - a.n;
  if (age <= 0) return 'today';
  if (age === 1) return 'yesterday';
  const weekday = (new Date(b.n * 86400000).getUTCDay() + 6) % 7; // Monday = 0
  const weekStart = b.n - weekday;
  if (a.n >= weekStart) return 'this-week';
  if (a.n >= weekStart - 7) return 'last-week';
  if (a.y === b.y && a.m === b.m) return 'this-month';
  const lastMonth = b.m === 1 ? { y: b.y - 1, m: 12 } : { y: b.y, m: b.m - 1 };
  if (a.y === lastMonth.y && a.m === lastMonth.m) return 'last-month';
  if (a.y === b.y) return 'this-year';
  return `y${a.y}`;
}

export interface DateSection<T> {
  key: string;
  label: string;
  items: T[];
}

/** Split an already date-sorted list into consecutive sections; items without a date join the previous section. */
export function groupByDate<T>(items: T[], getDate: (item: T) => string | null | undefined, now: number = Date.now()): DateSection<T>[] {
  const sections: DateSection<T>[] = [];
  for (const item of items) {
    const key = dateBucket(getDate(item), now) ?? sections[sections.length - 1]?.key ?? 'this-year';
    const last = sections[sections.length - 1];
    if (last && last.key === key) last.items.push(item);
    else sections.push({ key, label: bucketLabel(key), items: [item] });
  }
  return sections;
}

/** Parse the stored set of collapsed group keys. */
export function parseCollapsed(raw: string | null): Set<string> {
  try {
    const v = JSON.parse(raw ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}
