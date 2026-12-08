import type { TimelineItem } from '../../services/api/timeline.api';

export interface TimelineMonth {
  /** 'YYYY-MM' (Berlin calendar month), the fold key. */
  key: string;
  label: string;
  items: TimelineItem[];
}

const monthKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit' });
const monthName = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', month: 'long', year: 'numeric' });

function parse(value: string): number | null {
  const hasZone = /[zZ]|[+\-]\d{2}:?\d{2}$/.test(value);
  const t = new Date(hasZone ? value : `${value.replace(' ', 'T')}Z`).getTime();
  return Number.isNaN(t) ? null : t;
}

/** Groups items (already newest first) by calendar month, keeping their order. Items without a date are dropped. */
export function groupByMonth(items: TimelineItem[]): TimelineMonth[] {
  const groups: TimelineMonth[] = [];
  for (const item of items) {
    const t = item.date ? parse(item.date) : null;
    if (t === null) continue;
    const key = monthKey.format(new Date(t)).slice(0, 7);
    let group = groups[groups.length - 1];
    if (!group || group.key !== key) {
      const [y, m] = key.split('-').map(Number);
      group = { key, label: monthName.format(new Date(Date.UTC(y, m - 1, 1))), items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

export const EVENT_LABEL: Record<string, string> = {
  created: 'Created', due: 'Due', completed: 'Completed', changed: 'Changed', checked: 'Checked', added: 'File added', sent: 'Sent',
};

/** "Note created", "Activity due" ... for one row. */
export function itemLabel(item: TimelineItem): string {
  const kind = { note: 'Note', email: 'E-mail', activity: 'Activity', opportunity: 'Opportunity', file: 'File', linkedin: 'LinkedIn' }[item.type];
  if (item.type === 'file') return 'File added';
  if (item.type === 'linkedin') return 'LinkedIn message';
  return `${kind} ${(EVENT_LABEL[item.event] ?? item.event).toLowerCase()}`;
}
