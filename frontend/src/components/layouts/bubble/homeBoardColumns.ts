import type { ActionItem, ActionItemStatus } from '../../../types';

/** The three columns of the Activities card on Home. */
export const HOME_BOARD_STATUSES: { key: ActionItemStatus; label: string; tint: string }[] = [
  { key: 'open', label: 'Open', tint: 'var(--bx-sky)' },
  { key: 'in_progress', label: 'In progress', tint: 'var(--bx-butter)' },
  { key: 'completed', label: 'Done', tint: 'var(--bx-mint)' },
];

/** Key under which "show this private activity" is remembered for the session (Home board, Activities). */
export const activityPrivacyKey = (id: number) => `activity:${id}`;

const byDue = (x: ActionItem, y: ActionItem) => (x.due_date ?? '9999').localeCompare(y.due_date ?? '9999');

/** Rows per column: not archived; open and in progress by due date, done newest first. */
export function homeBoardColumns(items: ActionItem[]) {
  const live = items.filter((a) => !a.is_archived);
  return HOME_BOARD_STATUSES.map((s) => ({
    ...s,
    rows: live
      .filter((a) => a.status === s.key)
      .sort(s.key === 'completed' ? (x, y) => (y.completed_at ?? '').localeCompare(x.completed_at ?? '') : byDue),
  }));
}
