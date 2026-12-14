/** Account Performance: rows for the "Activity per account" card (pure, tested). */
export interface AccountActivityInput {
  account_id: number;
  account_name: string;
  total_notes: number;
  customer_calls: number;
  onsite_visits: number;
  internal_discussions: number;
  partner_meetings: number;
  action_items: number;
  total_activities: number;
}

export type AccountSort = 'total' | 'notes' | 'activities';

/** The parts of one bar, in a fixed order and colour (same as the meeting mix elsewhere in Statistics). */
export const SEGMENTS = [
  { key: 'onsite', label: 'On-site', color: 'var(--color-meeting-onsite)' },
  { key: 'customer', label: 'Customer call', color: 'var(--color-meeting-online)' },
  { key: 'partner', label: 'Partner', color: 'var(--color-meeting-partner)' },
  { key: 'internal', label: 'Internal', color: 'var(--color-meeting-internal)' },
  { key: 'other', label: 'Other notes', color: 'var(--bx-faint, #BAB9CC)' },
  { key: 'activities', label: 'Activities', color: 'var(--color-warning)' },
] as const;

export interface AccountActivityRow {
  id: number;
  name: string;
  notes: number;
  activities: number;
  total: number;
  /** value per segment key, in SEGMENTS order */
  parts: { key: string; value: number }[];
}

export function accountActivityRows(accounts: AccountActivityInput[], sort: AccountSort = 'total'): AccountActivityRow[] {
  const rows = accounts
    .filter((a) => a.total_activities > 0)
    .map((a) => {
      const typed = a.onsite_visits + a.customer_calls + a.partner_meetings + a.internal_discussions;
      const other = Math.max(0, a.total_notes - typed);
      return {
        id: a.account_id,
        name: a.account_name,
        notes: a.total_notes,
        activities: a.action_items,
        total: a.total_notes + a.action_items,
        parts: [
          { key: 'onsite', value: a.onsite_visits },
          { key: 'customer', value: a.customer_calls },
          { key: 'partner', value: a.partner_meetings },
          { key: 'internal', value: a.internal_discussions },
          { key: 'other', value: other },
          { key: 'activities', value: a.action_items },
        ],
      };
    });
  const value = (r: AccountActivityRow) => (sort === 'notes' ? r.notes : sort === 'activities' ? r.activities : r.total);
  return rows.sort((a, b) => value(b) - value(a) || b.total - a.total || a.name.localeCompare(b.name));
}
