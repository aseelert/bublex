/** Chat history of the assistant, kept in the browser (localStorage) only. */
import type { AgentPending, AgentStep, AgentTranscriptItem, CustomerCandidate } from '../../services/api/agent.api';
import { appStorage } from '../storage';

export type Entry =
  | { kind: 'user'; text: string }
  | { kind: 'assistant'; text: string; model?: string; external?: boolean }
  | { kind: 'steps'; steps: AgentStep[] }
  | { kind: 'notice'; text: string }
  | { kind: 'error'; text: string };

export interface Conversation {
  id: string;
  title: string;
  createdAt?: number; // missing on chats stored by an earlier version: updatedAt is used
  updatedAt: number;
  entries: Entry[];
  transcript: AgentTranscriptItem[];
  pending: AgentPending[] | null;
  candidates: CustomerCandidate[];
}

export const HISTORY_KEY = 'bublex.agent.history';
export const MAX_CONVERSATIONS = 30;
const MAX_STEP_RESULT = 4000; // keep localStorage small: the full result was shown when it happened

export function newConversation(): Conversation {
  const now = Date.now();
  return { id: `c${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, title: 'New chat', createdAt: now, updatedAt: now, entries: [], transcript: [], pending: null, candidates: [] };
}

export function titleFrom(entries: Entry[]): string {
  const first = entries.find((e): e is Extract<Entry, { kind: 'user' }> => e.kind === 'user');
  if (!first) return 'New chat';
  const text = first.text.replace(/\s+/g, ' ').trim();
  return text.length > 48 ? `${text.slice(0, 45)}...` : text;
}

export function loadHistory(storage: Pick<Storage, 'getItem'> = appStorage, key: string = HISTORY_KEY): Conversation[] {
  try {
    const parsed = JSON.parse(storage.getItem(key) || '[]');
    return Array.isArray(parsed) ? parsed.filter((c) => c && typeof c.id === 'string' && Array.isArray(c.entries)) : [];
  } catch {
    return [];
  }
}

function slim(conversation: Conversation): Conversation {
  return {
    ...conversation,
    entries: conversation.entries.map((e) => (e.kind === 'steps'
      ? { ...e, steps: e.steps.map((s) => ({ ...s, result: s.result && s.result.length > MAX_STEP_RESULT ? `${s.result.slice(0, MAX_STEP_RESULT)}...` : s.result })) }
      : e)),
  };
}

/** Insert or update one conversation (newest first, empty chats are not stored, at most MAX_CONVERSATIONS). */
export function upsert(list: Conversation[], conversation: Conversation): Conversation[] {
  const existing = list.find((c) => c.id === conversation.id);
  const rest = list.filter((c) => c.id !== conversation.id);
  if (conversation.entries.length === 0) return rest;
  // Opening a chat hands back the stored arrays unchanged: that is not an update.
  if (existing && existing.entries === conversation.entries && existing.transcript === conversation.transcript
    && existing.pending === conversation.pending && existing.candidates === conversation.candidates) return list;
  const createdAt = existing?.createdAt ?? conversation.createdAt ?? Date.now();
  return [slim({ ...conversation, title: titleFrom(conversation.entries), createdAt, updatedAt: Date.now() }), ...rest].slice(0, MAX_CONVERSATIONS);
}

export function remove(list: Conversation[], id: string): Conversation[] {
  return list.filter((c) => c.id !== id);
}

export function saveHistory(list: Conversation[], storage: Pick<Storage, 'setItem'> = appStorage, key: string = HISTORY_KEY): void {
  try {
    storage.setItem(key, JSON.stringify(list));
  } catch {
    // quota full: keep the newest half rather than losing the write
    try { storage.setItem(key, JSON.stringify(list.slice(0, Math.ceil(list.length / 2)))); } catch { /* ignore */ }
  }
}

/** "25 Nov 2026, 14:03" */
export function dateTimeLabel(ts: number): string {
  const d = new Date(ts);
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

/** "Today 14:03", "Yesterday", "12 Nov" */
export function whenLabel(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const days = Math.floor((new Date(now).setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86400000);
  if (days <= 0) return `Today ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  if (days === 1) return 'Yesterday';
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
}

/** Chats grouped by how long ago they were last updated, newest group first; empty groups are left out. */
export function groupByDay(list: Conversation[], now = Date.now()): { label: string; items: Conversation[] }[] {
  const groups = [
    { label: 'Today', items: [] as Conversation[] },
    { label: 'Yesterday', items: [] as Conversation[] },
    { label: 'Last 7 days', items: [] as Conversation[] },
    { label: 'Earlier', items: [] as Conversation[] },
  ];
  const today = new Date(now).setHours(0, 0, 0, 0);
  for (const c of list) {
    const days = Math.floor((today - new Date(c.updatedAt).setHours(0, 0, 0, 0)) / 86400000);
    groups[days <= 0 ? 0 : days === 1 ? 1 : days <= 7 ? 2 : 3].items.push(c);
  }
  return groups.filter((g) => g.items.length > 0);
}
