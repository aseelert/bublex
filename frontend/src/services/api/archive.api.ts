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
  clusters: Array<{ id: number; name: string; archived_at: string; accounts?: number }>;
  /** Archived notes of active accounts (titles only; archived_at = last change). */
  /** Archived activities of active accounts (archived_by: user | auto). */
  activities?: Array<{ id: number; title: string; account_id: number | null; account_name: string | null; archived_at: string | null; archived_by?: string | null; status?: string }>;
  notes?: Array<{ id: number; title: string; account_id: number; account_name: string; is_sensitive: boolean; archived_at: string }>;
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

export const getArchive = async (): Promise<ArchiveOverview> => (await apiClient.get('/archive')).data;
