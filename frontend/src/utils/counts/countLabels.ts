/**
 * Labels for activity and pipeline numbers. Every number the UI shows carries its word ("50 open",
 * "15 overdue", "30 archived"), so two screens never show different numbers under the same name.
 * The definitions live in backend/app/services/counts.py (open = open + in progress, not archived).
 */

export interface ActivityCounts {
  open: number;
  in_progress: number;
  completed: number;
  cancelled: number;
  active: number;
  archived: number;
  total: number;
  overdue: number;
  due_today: number;
  due_soon: number;
  open_accounts: number;
  due_soon_days?: number;
}

/** "50 open", "15 overdue": a number with its word. */
export const countLabel = (count: number, word: string): string => `${count} ${word}`;

/** "50 open · 15 overdue · 30 archived"; zero overdue / archived are left out, open always shows. */
export function activitySummary(c: Pick<ActivityCounts, 'open' | 'overdue' | 'archived'>): string {
  const parts = [countLabel(c.open, 'open')];
  if (c.overdue > 0) parts.push(countLabel(c.overdue, 'overdue'));
  if (c.archived > 0) parts.push(countLabel(c.archived, 'archived'));
  return parts.join(' · ');
}

/** Activities page subtitle: "50 open across 20 accounts · 15 overdue · 30 archived". */
export function activitiesSubtitle(c: Pick<ActivityCounts, 'open' | 'overdue' | 'archived'>, openAccounts: number): string {
  const [open, ...rest] = activitySummary(c).split(' · ');
  return [`${open} across ${openAccounts} account${openAccounts === 1 ? '' : 's'}`, ...rest].join(' · ');
}

/** Chip next to the page title: how many rows the list shows now (not a total). */
export function shownLabel(shown: number, listed: number): string {
  return shown === listed ? `${shown} shown` : `${shown} of ${listed} shown`;
}

/** Tooltip of the Activities badge in the dock / top bar. */
export function activitiesBadgeTitle(c: Pick<ActivityCounts, 'open' | 'overdue'>): string {
  return c.overdue > 0 ? `${c.open} open activities, ${c.overdue} overdue` : `${c.open} open activities`;
}

/** Tooltip of the Today badge: it counts things that need attention, which is not the activity total. */
export function todayBadgeTitle(attention: number): string {
  return `${attention} ${attention === 1 ? 'thing needs' : 'things need'} attention (overdue or due today, quiet accounts, search index)`;
}

/** Opportunities board: "59 shown" is split into its parts: "34 open + 20 untracked + 5 closed". */
export function opportunityBreakdown(parts: { open: number; untracked: number; closed: number }): string {
  return [countLabel(parts.open, 'open'), countLabel(parts.untracked, 'untracked'), countLabel(parts.closed, 'closed')].join(' + ');
}
