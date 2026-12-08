/**
 * Pure helpers for the Activities page: the removable filter chips and the stored shape of a saved view
 * (scope `activities`). No React, no network.
 */
import type { ActionItemStatus } from '../types';
import { readStoredPersonIds } from './personPicker';

export type DueFilterValue = 'overdue' | 'week' | null;
export type ActivityOrder = 'position' | 'due_date' | 'created_at';
export type ActivityGroup = 'none' | 'due' | 'status' | 'owner' | 'account';
export type ActivityViewMode = 'list' | 'kanban' | 'calendar';

/** What a saved activities view captures. */
export interface ActivityFilterState {
  accountIds: number[];
  personIds: number[];
  statuses: ActionItemStatus[];
  due: DueFilterValue;
  search: string;
  showArchived: boolean;
  orderBy?: ActivityOrder;
  groupBy?: ActivityGroup;
}

export const UNASSIGNED = -1;
const STATUSES: ActionItemStatus[] = ['open', 'in_progress', 'completed', 'cancelled'];
const ORDERS: ActivityOrder[] = ['position', 'due_date', 'created_at'];
const GROUPS: ActivityGroup[] = ['none', 'due', 'status', 'owner', 'account'];

export const STATUS_CHIP_LABEL: Record<ActionItemStatus, string> = {
  open: 'Open',
  in_progress: 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export type ChipKind = 'owner' | 'account' | 'status' | 'due' | 'search' | 'archived';

export interface FilterChip {
  key: string;
  kind: ChipKind;
  /** Id of the owner / account, or the status, when the chip removes one value of a list. */
  value?: number | string;
  label: string;
}

/** One chip per active filter value, in the order owner, account, status, due, search, archived. */
export function buildChips(
  state: Pick<ActivityFilterState, 'accountIds' | 'personIds' | 'statuses' | 'due' | 'search' | 'showArchived'>,
  personName: (id: number) => string,
  accountName: (id: number) => string,
): FilterChip[] {
  const chips: FilterChip[] = [];
  for (const id of state.personIds) {
    chips.push({ key: `owner:${id}`, kind: 'owner', value: id, label: `Owner: ${id === UNASSIGNED ? 'Unassigned' : personName(id)}` });
  }
  for (const id of state.accountIds) chips.push({ key: `account:${id}`, kind: 'account', value: id, label: `Account: ${accountName(id)}` });
  for (const s of state.statuses) chips.push({ key: `status:${s}`, kind: 'status', value: s, label: `Status: ${STATUS_CHIP_LABEL[s]}` });
  if (state.due) chips.push({ key: 'due', kind: 'due', label: state.due === 'overdue' ? 'Due: Overdue' : 'Due: This week' });
  const q = state.search.trim();
  if (q) chips.push({ key: 'search', kind: 'search', label: `Search: ${q}` });
  if (state.showArchived) chips.push({ key: 'archived', kind: 'archived', label: 'Archived shown' });
  return chips;
}

/** Stored shape of an `activities` view. Empty filters are left out. */
export function toActivityViewFilters(state: ActivityFilterState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (state.personIds.length) out.person_ids = [...state.personIds];
  if (state.accountIds.length) out.account_ids = [...state.accountIds];
  if (state.statuses.length) out.statuses = [...state.statuses];
  if (state.due) out.due = state.due;
  if (state.search.trim()) out.search = state.search.trim();
  if (state.showArchived) out.show_archived = true;
  if (state.orderBy) out.order_by = state.orderBy;
  if (state.groupBy) out.group_by = state.groupBy;
  return out;
}

const intList = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((v): v is number => typeof v === 'number' && Number.isInteger(v)) : [];

/**
 * Filters to apply for a stored view. Unknown or malformed keys are ignored. Owners and accounts that no
 * longer exist are dropped when the known ids are passed (Unassigned always stays).
 */
export function fromActivityViewFilters(
  stored: Record<string, unknown>,
  known?: { personIds?: ReadonlySet<number>; accountIds?: ReadonlySet<number> },
): ActivityFilterState {
  const personIds = readStoredPersonIds(stored).filter((id) => id === UNASSIGNED || !known?.personIds || known.personIds.has(id));
  const accountIds = intList(stored.account_ids).filter((id) => !known?.accountIds || known.accountIds.has(id));
  const statuses = Array.isArray(stored.statuses)
    ? stored.statuses.filter((s): s is ActionItemStatus => STATUSES.includes(s as ActionItemStatus))
    : [];
  const due: DueFilterValue = stored.due === 'overdue' || stored.due === 'week' ? stored.due : null;
  const orderBy = ORDERS.includes(stored.order_by as ActivityOrder) ? (stored.order_by as ActivityOrder) : undefined;
  const groupBy = GROUPS.includes(stored.group_by as ActivityGroup) ? (stored.group_by as ActivityGroup) : undefined;
  return {
    accountIds,
    personIds,
    statuses,
    due,
    search: typeof stored.search === 'string' ? stored.search : '',
    showArchived: stored.show_archived === true,
    orderBy,
    groupBy,
  };
}
