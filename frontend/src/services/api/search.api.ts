/**
 * Search API
 * Search and tags operations
 */
import { apiClient } from './client';
import type { SearchResult } from '../../types';

/** Tags used in notes of the given accounts (no accounts = all), most used first, with note counts. */
export const getAllTags = async (
  accountIds: number[] = [],
): Promise<{ tags: string[]; counts: Record<string, number> }> => {
  const response = await apiClient.get('/search/tags', {
    params: accountIds.length > 0 ? { account_ids: accountIds.join(',') } : {},
  });
  return response.data;
};

export type SearchParams = {
  query?: string;
  account_id?: number;
  /** Comma-separated account IDs; omit to search all accounts. */
  account_ids?: string;
  note_id?: number;
  /** Comma-separated note types (internal, customer, onsite, email, partner, generic). */
  meeting_types?: string;
  /** Only notes updated within the last N days. */
  updated_within_days?: number;
  tags?: string;
  search_type?: 'hybrid' | 'semantic' | 'fulltext';
  /** relevance (default) or newest (latest change first). */
  sort?: 'relevance' | 'newest';
  limit?: number;
  include_archived?: boolean;
  /** Include notes of personal accounts (default: left out). */
  include_private?: boolean;
  /** Show the closest notes by meaning even when nothing clearly matches ("Search anyway"). */
  relaxed?: boolean;
};

export const searchNotes = async (params: SearchParams): Promise<SearchResult[]> => {
  const response = await apiClient.get('/search', { params });
  return response.data;
};

/** Like searchNotes, plus whether an empty result could be filled with the closest notes (relaxed=true). */
export const searchNotesWithMeta = async (
  params: SearchParams,
): Promise<{ results: SearchResult[]; closestAvailable: boolean; wordsOnly: string | null }> => {
  const response = await apiClient.get('/search', { params });
  const mode = String(response.headers?.['x-search-mode'] ?? '').toLowerCase();
  return {
    results: response.data,
    closestAvailable: String(response.headers?.['x-search-closest-available'] ?? '').toLowerCase() === 'true',
    /** Why the search found words only (ai_off | vector_store_off | vector_store_unavailable), null otherwise. */
    wordsOnly: mode === 'words' ? String(response.headers?.['x-search-reason'] ?? '') || 'vector_store_off' : null,
  };
};
