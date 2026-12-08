/**
 * Bulk actions: one action on up to 200 notes / activities / accounts (POST .../bulk).
 * The answer holds one result per id, so a partly failed call can be shown and the failed rows kept selected.
 */
import { apiClient } from './client';

export interface BulkResult {
  id: number;
  status: 'ok' | 'failed';
  changed?: boolean;
  reason?: string;
}

export interface BulkAnswer {
  action: string;
  dry_run: boolean;
  total: number;
  ok: number;
  failed: number;
  results: BulkResult[];
  /** True when an Idempotency-Key was seen before and the stored answer is returned. */
  replayed?: boolean;
}

export type NoteBulkAction = 'archive' | 'unarchive' | 'add_tag' | 'remove_tag' | 'assign_person' | 'unassign_person' | 'move';
export type ActivityBulkAction = 'archive' | 'unarchive' | 'set_status' | 'set_due_date' | 'assign_person' | 'unassign_person' | 'move';

export interface NoteBulkParams { tag?: string; person_id?: number; account_id?: number }
export interface ActivityBulkParams { status?: string; due_date?: string | null; person_id?: number; account_id?: number }

const newKey = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export const bulkNotes = async (ids: number[], action: NoteBulkAction, params: NoteBulkParams = {}): Promise<BulkAnswer> =>
  (await apiClient.post('/notes/bulk', { ids, action, ...params }, { headers: { 'Idempotency-Key': newKey() } })).data;

export const bulkActionItems = async (ids: number[], action: ActivityBulkAction, params: ActivityBulkParams = {}): Promise<BulkAnswer> =>
  (await apiClient.post('/action-items/bulk', { ids, action, ...params }, { headers: { 'Idempotency-Key': newKey() } })).data;

export const bulkAccounts = async (ids: number[], action: 'archive' | 'restore'): Promise<BulkAnswer> =>
  (await apiClient.post('/accounts/bulk', { ids, action })).data;
