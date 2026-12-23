/**
 * Notes API
 * CRUD operations for notes and Milvus embeddings
 */
import { apiClient } from './client';
import type { Note, NoteCreate, NoteUpdate } from '../../types';
import { fetchAllNotePages, parseTotalCount } from '../../utils/notes/notePaging';
import type { BulkAnswer } from './bulk.api';

export interface NoteFilters {
  skip?: number;
  limit?: number;
  meeting_type?: 'internal' | 'online' | 'customer' | 'onsite' | 'email' | 'partner' | 'generic';
  tags?: string; // Comma-separated
  assigned_person_id?: number;
  /** Several people, comma separated (use personIdsParam): notes of ANY of them; union with assigned_person_id. */
  person_ids?: string;
  date_from?: string; // YYYY-MM-DD
  date_to?: string; // YYYY-MM-DD
  location_visited?: boolean;
  search?: string;
  /** position = custom order (default), updated / created = newest first */
  sort?: 'position' | 'updated' | 'created';
  /** true = only archived, false = only active, omitted = both */
  archived?: boolean;
  /** true = only pinned, false = only the others, omitted = both */
  pinned?: boolean;
  /** Pinned notes before the others, each part in the chosen sort. */
  pinned_first?: boolean;
}

/**
 * One page of an account's notes (the API returns at most 50 by default, 200 at most).
 * Prefer getAccountNotesPage or getAllAccountNotes: a plain call silently drops the rest.
 */
export const getAccountNotes = async (
  accountId: number,
  filters?: NoteFilters
): Promise<Note[]> => {
  const response = await apiClient.get(`/accounts/${accountId}/notes`, {
    params: filters || { skip: 0, limit: 50 },
  });
  return response.data;
};

/** One page plus the number of notes matching the filters (`X-Total-Count`; null if not reported). */
export const getAccountNotesPage = async (
  accountId: number,
  filters?: NoteFilters
): Promise<{ items: Note[]; total: number | null }> => {
  const response = await apiClient.get(`/accounts/${accountId}/notes`, {
    params: filters || { skip: 0, limit: 50 },
  });
  return { items: response.data, total: parseTotalCount(response.headers?.['x-total-count']) };
};

/** Every note matching the filters, loaded page by page (use where a complete set is needed). */
export const getAllAccountNotes = async (
  accountId: number,
  filters?: Omit<NoteFilters, 'skip' | 'limit'>
): Promise<Note[]> => {
  const result = await fetchAllNotePages<Note>((skip, limit) =>
    getAccountNotesPage(accountId, { ...filters, skip, limit })
  );
  return result.items;
};

export const getNote = async (id: number): Promise<Note> => {
  const response = await apiClient.get(`/notes/${id}`);
  return response.data;
};

export const getMostRecentNote = async (): Promise<Note> => {
  const response = await apiClient.get('/notes/recent/latest');
  return response.data;
};

export const createNote = async (note: NoteCreate): Promise<Note> => {
  const response = await apiClient.post(`/accounts/${note.account_id}/notes`, note);
  return response.data;
};

export const updateNote = async (id: number, note: NoteUpdate): Promise<Note> => {
  const response = await apiClient.put(`/notes/${id}`, note);
  return response.data;
};

export const updateNotePosition = async (id: number, position: number): Promise<Note> => {
  const response = await apiClient.put(`/notes/${id}/position`, null, {
    params: { position },
  });
  return response.data;
};

/** `to: 'bin'` = Recently deleted (restorable), `to: 'gone'` = for good; without it the feature `recently_deleted` decides. */
export const deleteNote = async (id: number, to?: 'bin' | 'gone'): Promise<void> => {
  await apiClient.delete(`/notes/${id}`, { params: to ? { permanent: to === 'gone' } : {} });
};

/** Brings notes back from Recently deleted (at most 200, one result per id). */
export const restoreDeletedNotes = async (ids: number[]): Promise<BulkAnswer> =>
  (await apiClient.post('/notes/restore', { ids })).data;

export const regenerateNoteEmbedding = async (id: number): Promise<Note> => {
  const response = await apiClient.post(`/notes/${id}/embedding`);
  return response.data;
};

export const archiveNote = async (id: number): Promise<Note> => {
  const response = await apiClient.put(`/notes/${id}/archive`);
  return response.data;
};

export const unarchiveNote = async (id: number): Promise<Note> => {
  const response = await apiClient.put(`/notes/${id}/unarchive`);
  return response.data;
};

export type MergeOriginalsChoice = 'archive' | 'delete' | 'keep';

export interface MergeNotesRequest {
  note_ids: number[];
  target_id?: number;
  title?: string;
  originals?: MergeOriginalsChoice;
  dry_run?: boolean;
}

export interface MergeMovedCounts {
  files: number; activities: number; opportunities: number; links: number;
  people: number; customers: number; tags: number;
}

/** POST /notes/merge. With dry_run nothing is written; the preview text is in `content`. */
export interface MergeNotesPreview {
  target_id: number; merged_ids: number[]; title: string; content: string;
  originals: MergeOriginalsChoice; moved: MergeMovedCounts; is_sensitive: boolean; dry_run: true;
}

export interface MergeNotesResult {
  note: Note; merged_ids: number[]; originals: MergeOriginalsChoice; moved: MergeMovedCounts;
}

export const previewMergeNotes = async (request: Omit<MergeNotesRequest, 'dry_run'>): Promise<MergeNotesPreview> => {
  const response = await apiClient.post('/notes/merge', { ...request, dry_run: true });
  return response.data;
};

export const mergeNotes = async (request: Omit<MergeNotesRequest, 'dry_run'>): Promise<MergeNotesResult> => {
  const response = await apiClient.post('/notes/merge', { ...request, dry_run: false });
  return response.data;
};

export const setNotePinned = async (id: number, pinned: boolean): Promise<Note> => {
  const response = await apiClient.put(`/notes/${id}/${pinned ? 'pin' : 'unpin'}`);
  return response.data;
};

export const markNoteSensitive = async (id: number): Promise<Note> => {
  const response = await apiClient.put(`/notes/${id}/sensitive`);
  return response.data;
};

export const unmarkNoteSensitive = async (id: number): Promise<Note> => {
  const response = await apiClient.put(`/notes/${id}/unsensitive`);
  return response.data;
};

// Milvus data inspection
export interface MilvusChunk {
  id: number;
  account_id: number;
  account_name: string;
  note_id: number;
  chunk_index: number;
  title: string;
  chunk_text: string;
  account_persons: string;
  assigned_persons: string;
  tags: string;
  opportunities: string;
  created_at: string;
  updated_at: string;
  embedding_dimension: number;
}

export interface MilvusChunksResponse {
  count: number;
  chunks: MilvusChunk[];
}

export const getMilvusChunksForNote = async (noteId: number): Promise<MilvusChunksResponse> => {
  const response = await apiClient.get('/milvus/chunks', {
    params: { note_id: noteId },
  });
  return response.data;
};

export interface TagSuggestion {
  tag: string;
  source: 'product' | 'competitor' | 'existing_tag' | 'keyword';
}

export interface EntitySuggestion {
  id: number;
  name: string;
  match: 'name' | 'first_name';
}

export interface MetadataSuggestions {
  tags: TagSuggestion[];
  people: EntitySuggestion[];
  customers: EntitySuggestion[];
}

/** Read-only: tags, people and customer contacts found in the note text. Nothing is saved. */
export const suggestNoteMetadata = async (payload: {
  title?: string;
  content?: string;
  /** Limits people and customers to this account, like the editor pickers. */
  account_id?: number;
  tags?: string[];
  assigned_person_ids?: number[];
  customer_ids?: number[];
}): Promise<MetadataSuggestions> => {
  const response = await apiClient.post('/notes/suggest-metadata', payload);
  return response.data;
};
