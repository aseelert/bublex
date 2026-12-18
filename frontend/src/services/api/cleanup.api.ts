/**
 * Clean-up API
 * Things in the data that could be tidied (GET /api/cleanup, and POST /api/cleanup with the ignored keys in the
 * body). Paged per group (`offset`, `limit`), filtered by `q` and `account_id`. See backend/app/api/cleanup.py.
 */
import { apiClient } from './client';

export type CleanupSeverity = 'high' | 'medium' | 'low';

export type CleanupGroupId =
  | 'overdue_activities'
  | 'notes_without_people'
  | 'contacts_missing_info'
  | 'duplicate_contacts'
  | 'opportunities_without_note'
  | 'links_without_stage'
  | 'unreadable_files'
  | 'people_without_title';

export type CleanupFix =
  | { kind: 'assign_people'; note_id: number; quick: true }
  | { kind: 'edit_contact'; customer_id: number; missing: Array<'title' | 'email'>; quick: true }
  | { kind: 'edit_person'; person_id: number; quick: true }
  | { kind: 'link_note'; opportunity_id: number; link?: string; quick: true }
  | { kind: 'set_stage'; opportunity_id: number; link?: string; quick: true }
  | { kind: 'activity'; activity_id: number; due_date: string; status: string; quick: true }
  | { kind: 'open_both'; ids: number[]; quick?: undefined }
  | { kind: 'open_note'; note_id: number; quick?: undefined };

export interface CleanupItem {
  type: 'note' | 'customer' | 'person' | 'opportunity' | 'activity' | 'file';
  /** Number, or a text id for attached files. */
  id: number | string;
  title: string;
  account_id: number | null;
  account_name: string | null;
  detail: string;
  /** `<group>:<type>:<id>`, the key "Ignore" keeps (set on the items of a page). */
  key?: string;
  fix: CleanupFix;
}

export interface CleanupAccountFacet {
  id: number | null;
  name: string | null;
  count: number;
}

export interface CleanupGroup {
  id: CleanupGroupId;
  label: string;
  hint: string;
  severity: CleanupSeverity;
  /** All findings of the group that are not ignored. */
  total: number;
  /** Findings that match `q` / `account_id` (what is paged); `items` holds one page of them. */
  count: number;
  /** Ignored findings that still exist. */
  ignored: number;
  offset: number;
  /** More matching findings follow after this page. */
  truncated: boolean;
  items: CleanupItem[];
  /** Accounts of the findings matching `q` (only when one `group` was asked for). */
  accounts?: CleanupAccountFacet[];
}

export interface CleanupResponse {
  groups: CleanupGroup[];
  totals: { count: number; quick: number; groups: number; ignored: number };
}

export interface CleanupQuery {
  group?: CleanupGroupId;
  limit?: number;
  offset?: number;
  q?: string;
  account_id?: number;
  sort?: 'default' | 'account';
  include_private?: boolean;
}

export const getCleanup = async (params?: CleanupQuery): Promise<CleanupResponse> => {
  const response = await apiClient.get('/cleanup', { params });
  return response.data;
};

/** Same as getCleanup, with the ignored keys (they can be many, so they go in a body; still read-only). */
export const queryCleanup = async (body: CleanupQuery & { ignored?: string[]; ignored_only?: boolean }): Promise<CleanupResponse> => {
  const response = await apiClient.post('/cleanup', body);
  return response.data;
};
