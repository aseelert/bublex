/** Slack and Teams chats as a note (feature flag `chat_capture`). */
import { apiClient } from './client';
import type { EmailSuggestions } from '../../types';

export interface ChatPreview {
  source: string;
  title: string;
  date: string;
  content: string;
  /** 0 for pasted text, which is kept as it is. */
  messages: number;
  people: string[];
  cut: boolean;
  /** Sent back when saving: a thread behind a link may have grown since. */
  confirm: string;
  duplicate: { note_id: number; title: string; account_id: number } | null;
  suggestions: EmailSuggestions;
}

export interface ChatImport {
  input: string;
  account_id: number | null;
  title: string;
  person_ids: number[];
  customer_ids: number[];
  is_sensitive: boolean;
  with_customer: boolean;
  allow_duplicate: boolean;
  confirm: string;
}

const SLOW = { timeout: 180_000 };
export const getChatConnections = async (): Promise<{ slack: boolean; teams: boolean }> => (await apiClient.get('/chat-capture')).data;
export const setSlackToken = async (token: string): Promise<{ workspace: string }> => (await apiClient.put('/chat-capture/slack-token', { token }, SLOW)).data;
export const deleteSlackToken = async (): Promise<void> => { await apiClient.delete('/chat-capture/slack-token'); };
export const previewChat = async (input: string): Promise<ChatPreview> => (await apiClient.post('/chat-capture/preview', { input }, SLOW)).data;
export const importChat = async (body: ChatImport): Promise<{ created: boolean; note: { note_id: number; title: string; account_id: number } }> =>
  (await apiClient.post('/chat-capture/import', body, SLOW)).data;
