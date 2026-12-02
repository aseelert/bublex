/** "Since your last visit": GET /accounts/{id}/changes?since=ISO. Read-only. */
import { apiClient } from './client';

export type AccountChangeType =
  | 'note_new' | 'note_updated' | 'activity_created' | 'activity_completed' | 'activity_overdue'
  | 'opportunity_new' | 'opportunity_changed' | 'file_new';

export interface AccountChangeItem {
  type: AccountChangeType;
  id: number;
  title: string;
  date: string | null;
  detail: string | null;
  /** Notes and files: the note to open. */
  note_id?: number;
}

export interface AccountChanges {
  account_id: number;
  since: string;
  counts: Record<'notes_new' | 'notes_updated' | 'activities_created' | 'activities_completed' | 'activities_overdue'
    | 'opportunities_new' | 'opportunities_changed' | 'files_new', number>;
  items: AccountChangeItem[];
  total: number;
}

export const getAccountChanges = async (accountId: number, since: string, limit = 20): Promise<AccountChanges> => {
  const response = await apiClient.get(`/accounts/${accountId}/changes`, { params: { since, limit } });
  return response.data;
};
