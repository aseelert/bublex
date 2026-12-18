/**
 * AI Chat API
 * Chat operations and context management
 */
import { apiClient } from './client';
import { postEventStream, type StreamHandlers, type StreamResult } from './stream';
import { stoppable } from './ai-stop.api';
import type { ChatResponse, MilvusContextResponse, OllamaStatus, OllamaPullResponse } from '../../types';

export const chat = async (
  message: string,
  accountId?: number,
  useAllNotes?: boolean,
  milvusOnly?: boolean,
  model?: string,
  selectedNoteIds?: number[],
  includeArchived?: boolean,
  signal?: AbortSignal
): Promise<ChatResponse> => {
  const response = await apiClient.post('/ai/chat', {
    message,
    account_id: accountId,
    use_all_notes: useAllNotes ?? false,
    milvus_only: milvusOnly ?? true,
    model: model || undefined,
    selected_note_ids: selectedNoteIds || null,
    include_archived: includeArchived ?? false,
  }, stoppable(signal));
  return response.data;
};

/** Same question as `chat`, streamed: `onToken` gets the raw text as it is written; the result is the full response. */
export const chatStream = (
  message: string,
  accountId: number | undefined,
  useAllNotes: boolean | undefined,
  selectedNoteIds: number[] | undefined,
  includeArchived: boolean | undefined,
  handlers: StreamHandlers = {}
): Promise<StreamResult<ChatResponse>> =>
  postEventStream<ChatResponse>('/ai/chat/stream', {
    message,
    account_id: accountId,
    use_all_notes: useAllNotes ?? false,
    milvus_only: true,
    selected_note_ids: selectedNoteIds || null,
    include_archived: includeArchived ?? false,
  }, handlers);

export const listAccountNotes = async (accountId: number, includeArchived?: boolean): Promise<{
  notes: Array<{
    id: number;
    title: string;
    created_at: string;
    updated_at: string;
    tags: string[];
    assigned_persons: Array<{ id: number; name: string; role_type: string }>;
    content_preview: string;
    time_group: string;
    meeting_type: string;
    /** The meeting date, when the note has one (YYYY-MM-DD). */
    due_date?: string | null;
  }>;
  total_count: number;
  available_tags: string[];
}> => {
  const response = await apiClient.get('/ai/notes/list', {
    params: {
      account_id: accountId,
      include_archived: includeArchived ?? false
    },
  });
  return response.data;
};

export const getOllamaStatus = async (): Promise<OllamaStatus> => {
  const response = await apiClient.get('/ai/ollama/status');
  return response.data;
};

export const getMilvusContext = async (
  accountId?: number,
  useAllNotes?: boolean
): Promise<MilvusContextResponse> => {
  const response = await apiClient.get('/ai/milvus/context', {
    params: {
      account_id: accountId,
      use_all_notes: useAllNotes ?? false,
    },
  });
  return response.data;
};

export const pullOllamaModel = async (name: string): Promise<OllamaPullResponse> => {
  const response = await apiClient.post('/ai/ollama/pull', { name });
  return response.data;
};

export const pullEmbeddingModel = async (): Promise<OllamaPullResponse> => {
  const response = await apiClient.post('/ai/ollama/pull-embedding');
  return response.data;
};
