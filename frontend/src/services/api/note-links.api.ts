/**
 * Note Links API Client
 * =====================
 * 
 * API client for managing bi-directional note relationships.
 * 
 * Functions:
 *   - getNoteLinks: Get all links for a note
 *   - createNoteLink: Create a link between notes
 *   - deleteNoteLink: Delete a note link
 *   - getNoteGraph: Get graph data for visualization
 *   - getNoteLineage: Linked-note graph plus linked activities in one call
 * 
 * Related Files:
 *   - backend/app/api/note_links.py: API endpoints
 *   - backend/app/models/note_link.py: Database model
 */

import { apiClient } from './client';

export interface NoteLink {
  id: number;
  source_note_id: number;
  target_note_id: number;
  link_type: string;
  created_at: string;
  source_note_title: string;
  target_note_title: string;
}

export interface NoteLinkCreate {
  target_note_id: number;
  link_type?: string;
}

export interface NoteGraphNode {
  id: number;
  title: string;
  account_id: number;
  meeting_type: string;
  created_at: string;
}

export interface NoteGraphEdge {
  source: number;
  target: number;
  link_type: string;
}

export interface NoteGraphData {
  nodes: NoteGraphNode[];
  edges: NoteGraphEdge[];
}

/**
 * Get all links for a note (both outgoing and incoming).
 */
export async function getNoteLinks(noteId: number): Promise<NoteLink[]> {
  const response = await apiClient.get(`/notes/${noteId}/links`);
  return response.data;
}

/**
 * Create a link between two notes.
 */
export async function createNoteLink(
  noteId: number,
  linkData: NoteLinkCreate
): Promise<NoteLink> {
  const response = await apiClient.post(`/notes/${noteId}/links`, linkData);
  return response.data;
}

/**
 * Delete a note link.
 */
export async function deleteNoteLink(linkId: number): Promise<void> {
  await apiClient.delete(`/note-links/${linkId}`);
}

/**
 * Get graph data for visualizing note relationships.
 */
export async function getNoteGraph(
  noteId: number,
  depth: number = 2
): Promise<NoteGraphData> {
  const response = await apiClient.get(`/notes/${noteId}/graph`, {
    params: { depth }
  });
  return response.data;
}

/** A note in the lineage graph. Title and metadata only, never content. */
export interface LineageNode {
  id: number;
  title: string;
  account_id: number;
  account_name: string | null;
  meeting_type: string;
  is_sensitive: boolean;
  is_archived: boolean;
  created_at: string | null;
}

/** A stored note link, source -> target. */
export interface LineageEdge {
  id: number;
  source: number;
  target: number;
  link_type: string;
}

/** An activity linked to at least one note of the graph. */
export interface LineageActivity {
  id: number;
  title: string;
  status: string;
  due_date: string | null;
  completed_at: string | null;
  is_archived: boolean;
  account_id: number;
  note_ids: number[];
  owners: string[];
}

export interface NoteLineage {
  root_note_id: number;
  depth: number;
  /** True when more notes were connected than are returned (the walk stops at 150 notes). */
  truncated: boolean;
  nodes: LineageNode[];
  edges: LineageEdge[];
  activities: LineageActivity[];
}

/**
 * Lineage of a note: the notes connected through note links (up to `depth` levels, both
 * directions), the links between them and the activities linked to any of those notes.
 */
export async function getNoteLineage(
  noteId: number,
  depth: number = 3,
  includeArchived: boolean = false
): Promise<NoteLineage> {
  const response = await apiClient.get(`/notes/${noteId}/lineage`, {
    params: { depth, include_archived: includeArchived }
  });
  return response.data;
}

export interface StackResult {
  note_id: number;
  under_note_id?: number;
  previous_under_note_id: number | null;
  link_id?: number;
  changed: boolean;
}

/** Stack a note under another note of the same account (moves it when it was stacked elsewhere). */
export async function stackNote(noteId: number, underNoteId: number): Promise<StackResult> {
  const response = await apiClient.post(`/notes/${noteId}/stack`, { under_note_id: underNoteId });
  return response.data;
}

/** Take a note out of its stack; the notes under it stay with it. */
export async function unstackNote(noteId: number): Promise<StackResult> {
  const response = await apiClient.delete(`/notes/${noteId}/stack`);
  return response.data;
}

export interface RelatedSuggestion {
  note_id: number;
  title: string;
  account_id: number;
  account_name: string | null;
  meeting_type: string;
  score: number;
  created_at: string | null;
  /** What it has in common with the open note: products, people, tags (names only). */
  shared?: { kind: 'product' | 'person' | 'tag' | string; label: string }[];
}

export interface RelatedNotes {
  note_id: number;
  suggestions: RelatedSuggestion[];
  /** Why the list is empty: sensitive_note | index_unavailable | ai_off | vector_store_off | vector_store_unavailable | not_indexed | null */
  reason: string | null;
  /** meaning (vector store) or words (search by meaning off, #114: shared tags, words and account). Absent on an older backend. */
  mode?: 'meaning' | 'words' | string;
}

/** Notes similar in meaning to this note and not yet linked to it (titles only). */
/** Similar notes. The note panel asks for the note's own account only (`sameAccountOnly`). */
export async function getRelatedNotes(noteId: number, limit: number = 5, sameAccountOnly = false): Promise<RelatedNotes> {
  const response = await apiClient.get(`/notes/${noteId}/related`, { params: { limit, same_account_only: sameAccountOnly } });
  return response.data;
}
