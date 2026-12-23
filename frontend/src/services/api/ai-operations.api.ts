/**
 * AI Operations API
 * Summarization, rewrite, and title generation
 */
import { apiClient } from './client';
import { postEventStream, type StreamHandlers, type StreamResult } from './stream';
import { stoppable } from './ai-stop.api';

/** An attachment considered for the AI summary and what became of it. */
export interface ContextAttachment {
  id: string;
  name: string;
  is_transcript: boolean;
  status: 'included' | 'truncated' | 'failed' | 'unreadable' | 'skipped';
  detail?: string | null;
}

export interface SummarizeNoteResponse {
  summary: string;
  model_used?: string;
  context_attachments?: ContextAttachment[];
}

export interface RewriteNoteResponse {
  rewritten_content: string;
  model_used?: string;
}

export interface GenerateTitleResponse {
  title: string;
  llm_model_used?: string;
}

export const summarizeNote = async (noteId: number, accountId: number, signal?: AbortSignal): Promise<SummarizeNoteResponse> => {
  const response = await apiClient.post('/ai/summarize-note', {
    note_id: noteId,
    account_id: accountId,
  }, stoppable(signal));
  return response.data;
};

/** Same as `summarizeNote`, streamed: `onToken` gets the summary text as it is written. */
export const summarizeNoteStream = (noteId: number, accountId: number, handlers: StreamHandlers = {}): Promise<StreamResult<SummarizeNoteResponse>> =>
  postEventStream<SummarizeNoteResponse>('/ai/summarize-note/stream', { note_id: noteId, account_id: accountId }, handlers);

export const summarizeActionItem = async (actionItemId: number, signal?: AbortSignal): Promise<SummarizeNoteResponse> => {
  const response = await apiClient.post(`/action-items/${actionItemId}/summarize`, undefined, stoppable(signal));
  return response.data;
};

export const rewriteNote = async (
  content: string,
  accountId: number | null,
  noteId?: number,
  noteTitle?: string,
  tags?: string[],
  assignedPersonIds?: number[],
  targetLanguage?: 'auto' | 'de' | 'en',
  signal?: AbortSignal
): Promise<RewriteNoteResponse> => {
  const response = await apiClient.post('/ai/rewrite-note', {
    content,
    account_id: accountId,
    note_id: noteId,
    note_title: noteTitle,
    tags: tags,
    assigned_person_ids: assignedPersonIds,
    target_language: targetLanguage || 'auto',
  }, stoppable(signal));
  return response.data;
};

export const generateTitle = async (
  content: string,
  maxLength: number = 60,
  targetLanguage?: 'auto' | 'de' | 'en',
  signal?: AbortSignal
): Promise<GenerateTitleResponse> => {
  const response = await apiClient.post('/ai/generate-title', {
    content,
    max_length: maxLength,
    target_language: targetLanguage || 'auto',
  }, stoppable(signal));
  return response.data;
};

/** Draft activity inferred from a note (nothing is saved server-side). */
export interface ActivityDraft {
  title: string;
  description?: string | null;
  due_date?: string | null;
  account_id: number;
  note_ids: number[];
  assigned_person_ids: number[];
  customer_ids: number[];
  ai_generated: boolean;
  llm_model_used?: string | null;
}

export const suggestActivityFromNote = async (noteId: number, signal?: AbortSignal): Promise<ActivityDraft> => {
  const response = await apiClient.post('/ai/suggest-activity', { note_id: noteId }, stoppable(signal));
  return response.data;
};

/** Every commitment in a note, for the review card (nothing is saved). `useModel=false` reads only checkboxes and next steps. */
export interface NotePromises {
  note_id: number;
  account_id: number;
  promises: import('../../utils/promises/promises').PromiseSuggestion[];
  already_tracked: number;
  ai_used: boolean;
  ai_error?: string | null;
  people: { id: number; name: string }[];
  customers: { id: number; name: string }[];
}

export const findNotePromises = async (noteId: number, useModel = true, signal?: AbortSignal): Promise<NotePromises> => {
  const response = await apiClient.post(`/ai/notes/${noteId}/promises`, { use_model: useModel }, stoppable(signal));
  return response.data;
};
