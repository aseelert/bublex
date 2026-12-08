/** Change history: GET /history. Read-only; rows are written by the server. */
import { apiClient } from './client';

export type HistoryAction = 'create' | 'update' | 'archive' | 'restore' | 'delete';
export type HistorySource = 'ui' | 'mcp' | 'assistant' | 'import' | 'system';
export type HistoryEntityType = 'account' | 'activity' | 'opportunity' | 'person' | 'customer' | 'note' | 'history';

export interface HistoryEvent {
  id: number;
  entity_type: HistoryEntityType;
  entity_id: number;
  account_id: number | null;
  label: string | null;
  action: HistoryAction;
  /** field -> [old, new]; long text is cut by the server. */
  changed_fields: Record<string, [unknown, unknown]> | null;
  source: HistorySource;
  created_at: string;
}

export interface HistoryResponse {
  total: number;
  count: number;
  events: HistoryEvent[];
}

export interface HistoryQuery {
  entity_type?: HistoryEntityType;
  entity_id?: number;
  account_id?: number;
  since?: string;
  action?: HistoryAction;
  source?: HistorySource;
  include_private?: boolean;
  limit?: number;
}

export const getHistory = async (query: HistoryQuery): Promise<HistoryResponse> => {
  const response = await apiClient.get('/history', { params: query });
  return response.data;
};
