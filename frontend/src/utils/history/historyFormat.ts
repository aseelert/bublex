import type { HistoryEvent, HistorySource } from '../../services/api/history.api';

const FIELD_LABEL: Record<string, string> = {
  name: 'Name', title: 'Title', description: 'Description', status: 'Status', due_date: 'Due date', due_time: 'Due time',
  due_end_time: 'End time', stage: 'Stage', outcome: 'Outcome', amount: 'Amount', currency: 'Currency', link: 'Link',
  last_checked: 'Last checked', regional_zuordnung: 'Region', location_city: 'City', location_address: 'Address',
  email: 'E-mail', phone: 'Phone', role_id: 'Role', is_personal: 'Private', include_in_calendar: 'In calendar',
};

const SOURCE_LABEL: Record<HistorySource, string> = {
  ui: 'App', mcp: 'MCP', assistant: 'Assistant', import: 'Import', system: 'System',
};

const ACTION_LABEL: Record<HistoryEvent['action'], string> = {
  create: 'Created', update: 'Changed', archive: 'Archived', restore: 'Restored', delete: 'Deleted',
};

export const sourceLabel = (source: HistorySource): string => SOURCE_LABEL[source] ?? source;
export const actionLabel = (action: HistoryEvent['action']): string => ACTION_LABEL[action] ?? action;

export function fieldLabel(field: string): string {
  return FIELD_LABEL[field] ?? field.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** A value as short text: empty values read "empty", ISO dates as DD.MM.YYYY, text cut at 40 characters. */
export function formatValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return 'empty';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  const text = String(value);
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(text);
  if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;
  return text.length > 40 ? `${text.slice(0, 40)}…` : text;
}

/** One line per changed field: "Stage: qualify → propose". */
export function changeLines(event: HistoryEvent): string[] {
  if (!event.changed_fields) return [];
  return Object.entries(event.changed_fields).map(([field, pair]) => {
    const [from, to] = Array.isArray(pair) ? pair : [null, pair];
    return `${fieldLabel(field)}: ${formatValue(from)} → ${formatValue(to)}`;
  });
}

/** "12.12.2026, 14:05" in the browser's time zone (the server sends UTC). */
export function eventTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Headline of a row: "Changed · MCP". */
export function headline(event: HistoryEvent): string {
  return `${actionLabel(event.action)} · ${sourceLabel(event.source)}`;
}
