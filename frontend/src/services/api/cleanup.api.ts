/**
 * Clean-up API
 * Things in the data that could be tidied (GET /api/cleanup). See backend/app/api/cleanup.py.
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
  | { kind: 'activity'; activity_id: number; due_date: string; quick: true }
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
  fix: CleanupFix;
}

export interface CleanupGroup {
  id: CleanupGroupId;
  label: string;
  hint: string;
  severity: CleanupSeverity;
  /** All findings; `items` holds at most `limit` of them. */
  count: number;
  truncated: boolean;
  items: CleanupItem[];
}

export interface CleanupResponse {
  groups: CleanupGroup[];
  totals: { count: number; quick: number; groups: number };
}

export const getCleanup = async (params?: { group?: CleanupGroupId; limit?: number; include_private?: boolean }): Promise<CleanupResponse> => {
  const response = await apiClient.get('/cleanup', { params });
  return response.data;
};
