/**
 * Action Items API
 * CRUD operations for action items
 */
import { apiClient } from './client';
import { fetchAllRows } from '../../utils/notes/notePaging';
import type { ActivityCounts } from '../../utils/counts/countLabels';
import type { ActionItem, ActionItemCreate, ActionItemUpdate, ActionItemStatus } from '../../types';

export const getActionItems = async (params?: {
  account_id?: number;
  note_id?: number;
  assigned_person_id?: number;
  /** Several people, comma separated (use personIdsParam): activities of ANY of them; union with assigned_person_id. */
  person_ids?: string;
  status?: ActionItemStatus;
  due_date_from?: string;
  due_date_to?: string;
  /** Archived activities are hidden unless true. */
  include_archived?: boolean;
  /** true = only archived, false = only active (overrides include_archived) */
  archived?: boolean;
  /** Include activities of personal accounts (default: left out of cross-account lists). */
  include_private?: boolean;
  order_by?: 'position' | 'due_date' | 'created_at';
  skip?: number;
  limit?: number;
}): Promise<ActionItem[]> => {
  // Without an explicit limit the API would stop at 100 activities: read every page instead.
  if (params?.limit === undefined && params?.skip === undefined) {
    return fetchAllRows<ActionItem>(async (skip, limit) =>
      (await apiClient.get('/action-items', { params: { ...params, skip, limit } })).data
    );
  }
  const response = await apiClient.get('/action-items', { params });
  return response.data;
};

/** Account that holds activities created without an account; `id` is null until the first one creates it. */
export const getDefaultActivityAccount = async (): Promise<{ id: number | null; name: string }> => {
  const response = await apiClient.get('/action-items/default-account');
  return response.data;
};

export const getActionItem = async (id: number): Promise<ActionItem> => {
  const response = await apiClient.get(`/action-items/${id}`);
  return response.data;
};

export const createActionItem = async (actionItem: ActionItemCreate): Promise<ActionItem> => {
  const response = await apiClient.post('/action-items', actionItem);
  return response.data;
};

export const updateActionItem = async (id: number, actionItem: ActionItemUpdate): Promise<ActionItem> => {
  const response = await apiClient.put(`/action-items/${id}`, actionItem);
  return response.data;
};

export const archiveActionItem = async (id: number): Promise<ActionItem> => {
  const response = await apiClient.put(`/action-items/${id}/archive`);
  return response.data;
};

export const unarchiveActionItem = async (id: number): Promise<ActionItem> => {
  const response = await apiClient.put(`/action-items/${id}/unarchive`);
  return response.data;
};

export const updateActionItemPosition = async (id: number, position: number): Promise<ActionItem> => {
  const response = await apiClient.put(`/action-items/${id}/position`, null, {
    params: { position },
  });
  return response.data;
};

export const deleteActionItem = async (id: number): Promise<void> => {
  await apiClient.delete(`/action-items/${id}`);
};

/** The one set of activity numbers (open, overdue, due soon, completed, cancelled, archived, total); same rules as every badge and the statistics. */
export const getActionItemCounts = async (params?: {
  account_id?: number;
  include_private?: boolean;
}): Promise<ActivityCounts> => {
  const response = await apiClient.get('/action-items/counts', { params });
  return response.data;
};
