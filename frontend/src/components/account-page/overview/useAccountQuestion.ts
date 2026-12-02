import { useCallback, useEffect, useRef, useState } from 'react';
import { askAccount, createNote } from '../../../services/api';
import { errorText, isBusyConflict, localDate } from '../../personal-sources/shared';
import { buildHistory, conversationNote, loadTurns, hasRecentSeed, newTurnId, saveTurns, type SeedTurn, type Turn } from './askConversation';
import { useAccountGuard } from './useAccountGuard';

export interface AccountQuestion {
  /** The text in the input box. */
  question: string;
  setQuestion: (q: string) => void;
  turns: Turn[];
  /** A turn is waiting for its answer; sending is disabled meanwhile. */
  busy: boolean;
  submit: (q: string) => Promise<void>;
  retry: (turnId: string) => Promise<void>;
  reset: () => void;
  /**
   * Adds a completed turn (a playbook result) to the end of the conversation, unless the same turn is
   * already there and still within the history sent. Refused (false) while a turn is waiting.
   */
  seedTurn: (turn: SeedTurn) => boolean;
  saveNote: () => Promise<void>;
  saving: boolean;
  saved: boolean;
  saveError: string;
}

function failure(e: unknown): string {
  if (isBusyConflict(e)) return errorText(e, 'Bublex is busy with another request. Try again in a moment.');
  const status = (e as { response?: { status?: number } })?.response?.status;
  if (status === 503) return errorText(e, 'The local model is not available. Is Ollama running?');
  if (!status) return errorText(e, 'No answer: Bublex could not be reached. Is it running?');
  return errorText(e, 'No answer. Is Ollama running?');
}

/**
 * The Ask conversation of the overview card. Each question goes out with the earlier answered turns as
 * history; only the latest request for the account shown updates state, nothing after unmount or an
 * account change. The conversation is kept per account in sessionStorage.
 */
export function useAccountQuestion(accountId: number, accountName = 'the account'): AccountQuestion {
  const [question, setQuestion] = useState('');
  const [turnsFor, setTurnsFor] = useState(accountId);
  const [turns, setTurns] = useState<Turn[]>(() => loadTurns(accountId));
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');
  const askSeq = useRef(0);
  const turnsRef = useRef(turns);
  turnsRef.current = turns;
  const isCurrent = useAccountGuard(accountId);

  // Another account: show its own conversation (derived during render, so no frame shows the old one).
  if (turnsFor !== accountId) {
    const loaded = loadTurns(accountId);
    setTurnsFor(accountId);
    setTurns(loaded);
    turnsRef.current = loaded;
    setSaved(false);
    setSaveError('');
    setQuestion('');
  }

  useEffect(() => {
    if (turnsFor === accountId) saveTurns(accountId, turns);
  }, [accountId, turnsFor, turns]);

  const busy = turns.some((t) => t.pending);

  /** Sends the question of turn `id`, with the answered turns before it as history. */
  const send = useCallback(async (id: string, q: string, before: Turn[]) => {
    const seq = ++askSeq.current;
    const latest = () => seq === askSeq.current && isCurrent(accountId);
    const update = (patch: Partial<Turn>) => setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    try {
      const res = await askAccount(accountId, q, buildHistory(before));
      if (latest()) update({ answer: res, error: undefined, pending: false });
    } catch (e) {
      if (latest()) update({ error: failure(e), pending: false });
    }
  }, [accountId, isCurrent]);

  const submit = useCallback(async (raw: string) => {
    const q = raw.trim();
    const current = turnsRef.current;
    if (q.length < 3 || current.some((t) => t.pending)) return;
    const turn: Turn = { id: newTurnId(), question: q, pending: true };
    const next = [...current, turn];
    turnsRef.current = next;
    setTurns(next);
    setQuestion('');
    setSaved(false);
    setSaveError('');
    await send(turn.id, q, current);
  }, [send]);

  const retry = useCallback(async (turnId: string) => {
    const current = turnsRef.current;
    const i = current.findIndex((t) => t.id === turnId);
    if (i < 0 || current.some((t) => t.pending)) return;
    const next = current.map((t) => (t.id === turnId ? { ...t, pending: true, error: undefined } : t));
    turnsRef.current = next;
    setTurns(next);
    await send(turnId, current[i].question, current.slice(0, i));
  }, [send]);

  const seedTurn = useCallback((seed: SeedTurn) => {
    const current = turnsRef.current;
    if (current.some((t) => t.pending)) return false;
    if (hasRecentSeed(current, seed)) return true;
    const next = [...current, { ...seed, id: newTurnId() }];
    turnsRef.current = next;
    setTurns(next);
    setSaved(false);
    setSaveError('');
    return true;
  }, []);

  const reset = useCallback(() => {
    askSeq.current++; // an answer still on its way is dropped
    turnsRef.current = [];
    setTurns([]);
    setQuestion('');
    setSaved(false);
    setSaveError('');
  }, []);

  const saveNote = useCallback(async () => {
    const current = turnsRef.current;
    if (saving || saved || !current.some((t) => t.answer)) return;
    setSaving(true);
    setSaveError('');
    try {
      const { title, content } = conversationNote(accountName, current, localDate());
      await createNote({ account_id: accountId, title, content, meeting_type: 'internal', assigned_person_ids: [], tags: ['ask'] });
      if (isCurrent(accountId)) setSaved(true);
    } catch (e) {
      if (isCurrent(accountId)) setSaveError(errorText(e, 'Could not save the note.'));
    } finally {
      if (isCurrent(accountId)) setSaving(false);
    }
  }, [saving, saved, accountId, accountName, isCurrent]);

  return { question, setQuestion, turns, busy, submit, retry, reset, seedTurn, saveNote, saving, saved, saveError };
}
