import type { ActionItem, ActionItemStatus } from '../../types';

export const STATUS_ORDER: ActionItemStatus[] = ['open', 'in_progress', 'completed', 'cancelled'];

export const STATUS_META: Record<ActionItemStatus, { label: string; dot: string; text: string; tint: string }> = {
  open: { label: 'Open', dot: 'text-blue-500', text: 'text-blue-700', tint: 'bg-blue-50 border-blue-200' },
  in_progress: { label: 'In progress', dot: 'text-orange-500', text: 'text-orange-700', tint: 'bg-orange-50 border-orange-200' },
  completed: { label: 'Completed', dot: 'text-green-600', text: 'text-green-700', tint: 'bg-green-50 border-green-200' },
  cancelled: { label: 'Cancelled', dot: 'text-apple-gray-400', text: 'text-apple-gray-600', tint: 'bg-apple-gray-50 border-apple-gray-200' },
};

export const nextStatus = (status: ActionItemStatus): ActionItemStatus =>
  status === 'open' ? 'in_progress' : status === 'in_progress' ? 'completed' : 'open';

export const isClosed = (status: ActionItemStatus) => status === 'completed' || status === 'cancelled';

/** Server timestamps are UTC without a zone suffix; read them as UTC, not local time. */
export const parseServerDate = (value: string) => new Date(/(Z|[+-]\d\d:?\d\d)$/i.test(value) || !value.includes('T') ? value : `${value}Z`);

export const formatServerDate = (value?: string | null): string | null => {
  if (!value) return null;
  const date = parseServerDate(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }),
  });
};

/** "Completed on 3 Mar" for a completed activity with a completion date. */
export const completedLabel = (item: Pick<ActionItem, 'status' | 'completed_at'>): string | null => {
  const date = item.status === 'completed' ? formatServerDate(item.completed_at) : null;
  return date ? `Completed on ${date}` : null;
};

/** Badge text for an archived activity: auto-archived ones say so and when. */
export const archivedLabel = (item: Pick<ActionItem, 'archived_by' | 'archived_at'>): string => {
  if (item.archived_by !== 'auto') return 'Archived';
  const date = formatServerDate(item.archived_at);
  return date ? `Auto-archived ${date}` : 'Auto-archived';
};

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

/** Parses a YYYY-MM-DD (or ISO) due date as a local calendar day. */
const parseDay = (value: string) => {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};

/** Whole days from today until the due date (negative = overdue). */
export const daysUntil = (due?: string | null): number | null => {
  if (!due) return null;
  return Math.round((parseDay(due).getTime() - startOfToday().getTime()) / 86_400_000);
};

/** Archived activities never count as overdue or due soon: they are out of the way on purpose. */
export const isOverdue = (item: Pick<ActionItem, 'due_date' | 'status' | 'is_archived'>) => {
  const days = daysUntil(item.due_date);
  return days !== null && days < 0 && !isClosed(item.status) && !item.is_archived;
};

export const isDueThisWeek = (item: Pick<ActionItem, 'due_date' | 'status' | 'is_archived'>) => {
  const days = daysUntil(item.due_date);
  return days !== null && days >= 0 && days <= 7 && !isClosed(item.status) && !item.is_archived;
};

export type DueTone = 'overdue' | 'today' | 'soon' | 'later' | 'done';

export const describeDue = (item: Pick<ActionItem, 'due_date' | 'status' | 'is_archived'>): { label: string; tone: DueTone } | null => {
  const days = daysUntil(item.due_date);
  if (days === null || !item.due_date) return null;
  const dueDay = parseDay(item.due_date);
  const absolute = dueDay.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(dueDay.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }),
  });
  if (isClosed(item.status) || item.is_archived) return { label: absolute, tone: 'done' };
  if (days < -1) return { label: `${-days} days overdue`, tone: 'overdue' };
  if (days === -1) return { label: 'Yesterday', tone: 'overdue' };
  if (days === 0) return { label: 'Today', tone: 'today' };
  if (days === 1) return { label: 'Tomorrow', tone: 'soon' };
  if (days <= 7) return { label: `In ${days} days · ${absolute}`, tone: 'soon' };
  return { label: absolute, tone: 'later' };
};

export const DUE_TONE_CLASS: Record<DueTone, string> = {
  overdue: 'bg-red-100 text-red-700 border-red-200',
  today: 'bg-amber-100 text-amber-800 border-amber-200',
  soon: 'bg-amber-50 text-amber-700 border-amber-100',
  later: 'bg-apple-gray-100 text-apple-gray-700 border-apple-gray-200',
  done: 'bg-apple-gray-50 text-apple-gray-500 border-apple-gray-200',
};

export type GroupBy = 'none' | 'due' | 'status' | 'owner' | 'account';

/** Items shown per group before "Show next" (the list stays short even with hundreds of activities). */
export const GROUP_PAGE_SIZE = 15;

export interface ItemGroup {
  key: string;
  label: string;
  hint?: string;
  accent: string;
  items: ActionItem[];
}

const DUE_GROUPS: { key: string; label: string; accent: string }[] = [
  { key: 'overdue', label: 'Overdue', accent: 'bg-red-500' },
  { key: 'today', label: 'Today', accent: 'bg-amber-500' },
  { key: 'week', label: 'This week', accent: 'bg-blue-500' },
  { key: 'later', label: 'Later', accent: 'bg-apple-gray-400' },
  { key: 'none', label: 'No due date', accent: 'bg-apple-gray-300' },
  { key: 'closed', label: 'Done', accent: 'bg-green-500' },
];

const dueBucket = (item: ActionItem): string => {
  if (isClosed(item.status)) return 'closed';
  const days = daysUntil(item.due_date);
  if (days === null) return 'none';
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  if (days <= 7) return 'week';
  return 'later';
};

export const ARCHIVED_GROUP_KEY = 'archived';

/** Groups the list; archived items (only present when "Show archived" is on) go in their own group at the end. */
export const groupItems = (items: ActionItem[], groupBy: GroupBy, accountName: (id: number) => string = (id) => `Account ${id}`): ItemGroup[] => {
  const active = items.filter((i) => !i.is_archived);
  const archived = items.filter((i) => i.is_archived);
  const groups = groupActive(active, groupBy, accountName);
  if (archived.length > 0) {
    groups.push({ key: ARCHIVED_GROUP_KEY, label: 'Archived', accent: 'bg-apple-gray-400', items: archived });
  }
  return groups;
};

const groupActive = (items: ActionItem[], groupBy: GroupBy, accountName: (id: number) => string): ItemGroup[] => {
  if (groupBy === 'account') {
    // One stack per account: open and in-progress first, completed and cancelled at the end of the stack.
    const byAccount = new Map<number, ActionItem[]>();
    for (const item of items) byAccount.set(item.account_id, [...(byAccount.get(item.account_id) ?? []), item]);
    return [...byAccount.entries()]
      .map(([id, list]) => {
        const ordered = [...list.filter((i) => !isClosed(i.status)), ...list.filter((i) => isClosed(i.status))];
        const open = list.length - list.filter((i) => isClosed(i.status)).length;
        const done = list.length - open;
        return { key: `a${id}`, label: accountName(id), hint: `${open} open${done ? ` · ${done} done` : ''}`, accent: 'bg-primary', items: ordered, open };
      })
      .sort((a, b) => b.open - a.open || a.label.localeCompare(b.label))
      .map(({ open: _open, ...group }) => group);
  }
  if (groupBy === 'due') {
    return DUE_GROUPS.map((g) => ({ ...g, items: items.filter((i) => dueBucket(i) === g.key) })).filter((g) => g.items.length > 0);
  }
  if (groupBy === 'status') {
    const accents: Record<ActionItemStatus, string> = {
      open: 'bg-blue-500',
      in_progress: 'bg-orange-500',
      completed: 'bg-green-500',
      cancelled: 'bg-apple-gray-400',
    };
    return STATUS_ORDER.map((s) => ({
      key: s,
      label: STATUS_META[s].label,
      accent: accents[s],
      items: items.filter((i) => i.status === s),
    })).filter((g) => g.items.length > 0);
  }
  if (groupBy === 'owner') {
    const byOwner = new Map<number, ItemGroup>();
    const unassigned: ActionItem[] = [];
    for (const item of items) {
      const owners = item.assigned_persons ?? [];
      if (owners.length === 0) unassigned.push(item);
      for (const p of owners) {
        const group = byOwner.get(p.id) ?? {
          key: `p${p.id}`,
          label: p.name,
          hint: (p.role?.name ?? p.role_type ?? '').replace(/_/g, ' '),
          accent: 'bg-primary',
          items: [],
        };
        group.items.push(item);
        byOwner.set(p.id, group);
      }
    }
    const groups = [...byOwner.values()].sort((a, b) => a.label.localeCompare(b.label));
    if (unassigned.length > 0) {
      groups.push({ key: 'unassigned', label: 'Unassigned', hint: 'Nobody owns these yet', accent: 'bg-amber-500', items: unassigned });
    }
    return groups;
  }
  return [{ key: 'all', label: 'All activities', accent: 'bg-apple-gray-400', items }];
};

const hhmm = (value?: string | null): string | null => (value ? value.slice(0, 5) : null);

/** "14:00" or "10:00–12:30" for an activity with a time; null for a whole-day one (or a time without a date). */
export const formatDueTime = (item: Pick<ActionItem, 'due_date' | 'due_time' | 'due_end_time'>): string | null => {
  const start = hhmm(item.due_time);
  if (!item.due_date || !start) return null;
  const end = hhmm(item.due_end_time);
  return end ? `${start}–${end}` : start;
};

export type DueMode = 'date' | 'time' | 'range';

export const dueModeOf = (item?: Pick<ActionItem, 'due_time' | 'due_end_time'> | null): DueMode =>
  item?.due_end_time ? 'range' : item?.due_time ? 'time' : 'date';

/** Time fields to send for the chosen mode; null clears a stored value. */
export const dueTimesFor = (mode: DueMode, start: string, end: string): { due_time: string | null; due_end_time: string | null } => ({
  due_time: mode === 'date' || !start ? null : start,
  due_end_time: mode === 'range' && start && end ? end : null,
});

/** Error text for the chosen times, or null when they are fine. */
export const dueTimesError = (mode: DueMode, start: string, end: string): string | null => {
  if (mode === 'date') return null;
  if (!start) return 'Choose a start time.';
  if (mode === 'range' && (!end || end <= start)) return 'The end time must be after the start time.';
  return null;
};

// ---- Outlook-style date and time picker ----

/** Length of a timed activity without an end time (matches the calendar export). */
export const DEFAULT_EVENT_MINUTES = 30;

const toMinutes = (time: string): number => {
  const [h, m] = time.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};
const fromMinutes = (total: number): string => {
  const clamped = Math.max(0, Math.min(total, 23 * 60 + 59));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
};

/** "00:00", "00:15", ... "23:45". */
export const timeOptions = (stepMinutes = 15): string[] => {
  const out: string[] = [];
  for (let m = 0; m < 24 * 60; m += stepMinutes) out.push(fromMinutes(m));
  return out;
};

/** `time` plus `minutes`, held inside the same day (never past 23:59). */
export const addMinutes = (time: string, minutes: number): string => fromMinutes(toMinutes(time) + minutes);

/** "30 min", "1 h", "1 h 30 min". */
export const durationLabel = (start: string, end: string): string => {
  const total = Math.max(0, toMinutes(end) - toMinutes(start));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
};

/** The new end when the start moves: the length stays (like Outlook), the end stays after the start. */
export const shiftEnd = (oldStart: string, oldEnd: string, newStart: string): string => {
  const length = oldEnd && oldStart && toMinutes(oldEnd) > toMinutes(oldStart) ? toMinutes(oldEnd) - toMinutes(oldStart) : DEFAULT_EVENT_MINUTES;
  const end = toMinutes(newStart) + length;
  return end > 23 * 60 + 59 ? '23:59' : fromMinutes(end);
};

/** End-time choices after `start` (15-minute steps) with their durations; a stored odd value stays selectable. */
export const endOptions = (start: string, current = ''): { value: string; label: string }[] => {
  const values = timeOptions().filter((t) => toMinutes(t) > toMinutes(start));
  if (toMinutes(start) < 23 * 60 + 59 && !values.includes('23:59')) values.push('23:59');
  if (current && toMinutes(current) > toMinutes(start) && !values.includes(current)) values.push(current);
  values.sort();
  return values.map((value) => ({ value, label: `${value} (${durationLabel(start, value)})` }));
};

export const startOptions = (current = ''): string[] => {
  const values = timeOptions();
  if (current && !values.includes(current)) values.push(current);
  return values.sort();
};

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Today, Tomorrow and next Monday as YYYY-MM-DD. */
export const quickDates = (now: Date = new Date()): { label: string; value: string }[] => {
  const day = (offset: number) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    return isoDay(d);
  };
  const untilMonday = ((8 - now.getDay()) % 7) || 7;
  return [
    { label: 'Today', value: day(0) },
    { label: 'Tomorrow', value: day(1) },
    { label: 'Next week', value: day(untilMonday) },
  ];
};

/** "Wed 21 Oct, 10:00 to 11:30 (1 h 30 min)" or "Wed 21 Oct, all day". */
export const dueSummary = (date: string, allDay: boolean, start: string, end: string): string => {
  if (!date) return '';
  const label = parseDay(date).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
  if (allDay || !start) return `${label}, all day`;
  return end ? `${label}, ${start} to ${end} (${durationLabel(start, end)})` : `${label}, ${start}`;
};

/** Activities of business accounts first, those of personal accounts apart (shown in their own "Private" box). */
export function splitPrivate<T extends { account_id: number }>(items: T[], isPersonal: (accountId: number) => boolean): { business: T[]; personal: T[] } {
  const business: T[] = [];
  const personal: T[] = [];
  for (const item of items) (isPersonal(item.account_id) ? personal : business).push(item);
  return { business, personal };
}

/** Items of a group that are shown now: the first `shown`, or all of them. */
export const visibleItems = <T,>(items: T[], shown: number | undefined): T[] => items.slice(0, shown ?? GROUP_PAGE_SIZE);
