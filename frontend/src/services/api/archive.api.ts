/**
 * Archive API
 * Archive / restore for accounts, people, customer contacts and clusters, the account impact
 * numbers, the "remove content" action and the archive overview (see docs/features/archive.md).
 */
import { apiClient } from './client';
import type { Account, Cluster, Customer, Person } from '../../types';

export type ArchiveKind = 'account' | 'person' | 'customer' | 'cluster';

const PATH: Record<ArchiveKind, string> = {
  account: 'accounts',
  person: 'persons',
  customer: 'customers',
  cluster: 'clusters',
};

/** What archive, "remove content" and delete touch for one account. */
export interface AccountImpact {
  account: { id: number; name: string; archived_at: string | null };
  counts: {
    notes: number;
    notes_sensitive: number;
    note_versions: number;
    activities: number;
    activities_open: number;
    opportunities: number;
    files: number;
    team: number;
    customers: number;
    linkedin_contacts: number;
    recurring_activities: number;
  };
  other_accounts_links: {
    notes_linked_to_other_accounts?: number;
    opportunities_linking_elsewhere?: number;
  };
}

export interface PurgeContentResult {
  backup_path: string;
  deleted: { notes: number; activities: number; opportunities: number; files: number };
}

export type PurgeInclude = 'notes' | 'activities' | 'opportunities' | 'files';

export interface ArchiveOverview {
  accounts: Array<{
    id: number;
    name: string;
    archived_at: string;
    counts: { notes: number; activities: number; opportunities: number };
  }>;
  persons: Array<{ id: number; name: string; archived_at: string }>;
  customers: Array<{ id: number; name: string; archived_at: string }>;
  /** `accounts` is the list of member accounts (it was typed as a number before, so the count never showed). */
  clusters: Array<{ id: number; name: string; archived_at: string; accounts?: Array<{ id: number; name: string }> }>;
  /** Archived rows per kind (no paging). */
  counts?: ArchiveCounts;
  /** Archived activities of active accounts (archived_by: user | auto). */
  activities?: Array<{ id: number; title: string; account_id: number | null; account_name: string | null; archived_at: string | null; archived_by?: string | null; status?: string }>;
  /** Archived notes of active accounts (titles only; archived_at here is the last change, see ArchiveNoteItem). */
  notes?: Array<{ id: number; title: string; account_id: number; account_name: string; is_sensitive: boolean; archived_at: string }>;
}

/* ---- Archive page at scale: one kind at a time, filtered and paged (GET /api/archive?kind=...) ---- */

export type ArchiveListKind = 'notes' | 'activities' | 'accounts' | 'people' | 'contacts' | 'clusters' | 'deleted';
/** The kinds with many rows: select, restore and delete several at once. `deleted` = notes in Recently deleted. */
export type ArchiveBulkKind = 'notes' | 'activities' | 'deleted';

export interface ArchiveCounts {
  notes: number;
  activities: number;
  accounts: number;
  people: number;
  contacts: number;
  clusters: number;
  /** Archived rows; `deleted` (notes in Recently deleted) is not part of it. */
  total: number;
  deleted: number;
}

/** `date` is what the list sorts and groups by: the archive time, or the last change when no archive time is
 *  recorded (`date_kind: 'changed'`; always so for archived notes), or when a note was deleted. */
interface ArchiveItemBase {
  id: number;
  date: string | null;
  date_kind: 'archived' | 'changed' | 'deleted';
  archived_at: string | null;
}
export interface ArchiveNoteItem extends ArchiveItemBase {
  title: string; account_id: number; account_name: string; account_is_personal: boolean; is_sensitive: boolean; changed_at: string | null;
}
export interface ArchiveActivityItem extends ArchiveItemBase {
  title: string; account_id: number | null; account_name: string | null; account_is_personal: boolean;
  archived_by: string | null; status: string | null;
}
export interface ArchiveAccountItem extends ArchiveItemBase {
  name: string; is_personal: boolean; counts: { notes: number; activities: number; opportunities: number };
}
export interface ArchiveClusterItem extends ArchiveItemBase {
  name: string; accounts: Array<{ id: number; name: string }>; account_count: number;
}
export interface ArchiveNamedItem extends ArchiveItemBase { name: string }
export type ArchiveItem = ArchiveNoteItem | ArchiveActivityItem | ArchiveAccountItem | ArchiveClusterItem | ArchiveNamedItem;

export interface ArchiveFacets {
  /** YYYY-MM (in your time zone) -> rows, for the current filters without the date filter. */
  months: Array<{ month: string; count: number }>;
  /** Notes and activities: accounts with rows, for the current filters without the account filter. */
  accounts?: Array<{ id: number; name: string; is_personal: boolean; count: number }>;
  /** Activities: archived automatically or by you, without the source filter. */
  sources?: { auto: number; manual: number };
}

export interface ArchivePage<T extends ArchiveItem = ArchiveItem> {
  kind: ArchiveListKind;
  items: T[];
  total: number;
  offset: number;
  limit: number;
  has_more: boolean;
  sort: ArchiveSort;
  counts: ArchiveCounts;
  facets?: ArchiveFacets;
}

export type ArchiveSort = 'recent' | 'oldest' | 'name';

export interface ArchiveQuery {
  kind: ArchiveListKind;
  q?: string;
  account_id?: number;
  from?: string;
  to?: string;
  source?: 'auto' | 'manual';
  sensitive?: 'only' | 'hide';
  include_private?: boolean;
  sort?: ArchiveSort;
  offset?: number;
  limit?: number;
  /** Minutes east of UTC, so months and days match the dates shown. */
  tz_offset?: number;
}

export interface ArchiveDeleteAnswer {
  kind: ArchiveBulkKind;
  total: number;
  ok: number;
  failed: number;
  results: Array<{ id: number; status: 'ok' | 'failed'; reason?: string }>;
}

const archive = async <T>(kind: ArchiveKind, id: number): Promise<T> =>
  (await apiClient.post(`/${PATH[kind]}/${id}/archive`)).data;
const restore = async <T>(kind: ArchiveKind, id: number): Promise<T> =>
  (await apiClient.post(`/${PATH[kind]}/${id}/restore`)).data;

export const archiveAccount = (id: number) => archive<Account>('account', id);
export const restoreAccount = (id: number) => restore<Account>('account', id);
export const archivePerson = (id: number) => archive<Person>('person', id);
export const restorePerson = (id: number) => restore<Person>('person', id);
export const archiveCustomer = (id: number) => archive<Customer>('customer', id);
export const restoreCustomer = (id: number) => restore<Customer>('customer', id);
export const archiveCluster = (id: number) => archive<Cluster>('cluster', id);
export const restoreCluster = (id: number) => restore<Cluster>('cluster', id);

/** Archive or restore by kind (used by the shared undo toast and the Archive page). */
export const archiveEntity = (kind: ArchiveKind, id: number) => archive<unknown>(kind, id);
export const restoreEntity = (kind: ArchiveKind, id: number) => restore<unknown>(kind, id);

export const getAccountImpact = async (id: number): Promise<AccountImpact> =>
  (await apiClient.get(`/accounts/${id}/impact`)).data;

/** Permanently deletes the notes, activities, opportunities and files of an ARCHIVED account (backup first). */
export const purgeAccountContent = async (
  id: number,
  confirmName: string,
  include?: PurgeInclude[],
): Promise<PurgeContentResult> =>
  (await apiClient.post(`/accounts/${id}/purge-content`, { confirm_name: confirmName, ...(include ? { include } : {}) })).data;

/** Everything archived in one answer, not paged (kept for scripts; the Archive page uses getArchivePage). */
export const getArchive = async (): Promise<ArchiveOverview> => (await apiClient.get('/archive')).data;

/** One kind of the archive, filtered and paged, with counts per kind and facets. */
export const getArchivePage = async (query: ArchiveQuery): Promise<ArchivePage> => {
  const params = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== '' && v !== false));
  return (await apiClient.get('/archive', { params })).data;
};

export const getArchiveCounts = async (includePrivate = false): Promise<ArchiveCounts> =>
  (await apiClient.get('/archive/counts', { params: includePrivate ? { include_private: true } : {} })).data;

/** Permanently deletes up to 200 ARCHIVED notes or activities, or notes in Recently deleted (one result per id). */
export const deleteArchived = async (kind: ArchiveBulkKind, ids: number[]): Promise<ArchiveDeleteAnswer> =>
  (await apiClient.post('/archive/delete', { kind, ids })).data;
