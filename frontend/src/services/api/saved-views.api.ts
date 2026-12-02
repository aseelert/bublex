/**
 * Saved views API
 * Named filter presets stored on the server (Filters menu → Saved views).
 */
import { apiClient } from './client';

export type SavedViewScope = 'accounts' | 'notes' | 'activities';

export interface SavedView {
  id: number;
  scope: SavedViewScope;
  name: string;
  /** Filter values; the keys depend on the scope (accounts: person_ids [list of ids; older views hold a single person_id], search, only_with_notes). */
  filters: Record<string, unknown>;
  position: number;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface SavedViewDraft {
  scope: SavedViewScope;
  name: string;
  filters: Record<string, unknown>;
}

export const getSavedViews = async (scope?: SavedViewScope): Promise<SavedView[]> => {
  const response = await apiClient.get('/saved-views', { params: scope ? { scope } : undefined });
  return response.data;
};

export const createSavedView = async (draft: SavedViewDraft): Promise<SavedView> => {
  const response = await apiClient.post('/saved-views', draft);
  return response.data;
};

export const updateSavedView = async (
  id: number,
  update: { name?: string; filters?: Record<string, unknown>; position?: number },
): Promise<SavedView> => {
  const response = await apiClient.put(`/saved-views/${id}`, update);
  return response.data;
};

export const deleteSavedView = async (id: number): Promise<void> => {
  await apiClient.delete(`/saved-views/${id}`);
};

/** Idempotent bulk import (names that already exist in a scope are skipped). */
export const importSavedViews = async (views: SavedViewDraft[]): Promise<{ imported: number; skipped: number }> => {
  const response = await apiClient.post('/saved-views/import', { views });
  return response.data;
};
