import type { AccountAnswer, AskTurn, PlaybookResult } from '../../../services/api';
import { playbookLabel } from './playbookUtils';

/** One question of the Ask conversation and what came back for it. */
export interface Turn {
  id: string;
  question: string;
  answer?: AccountAnswer;
  error?: string;
  pending?: boolean;
  /** Set on a turn seeded from a playbook result: the skill title and the seller's request. */
  playbook?: { title: string; request: string };
}

/** A completed turn to put into the conversation without asking the model (e.g. a playbook result). */
export type SeedTurn = Omit<Turn, 'id' | 'pending' | 'error'> & { answer: AccountAnswer };

/** What the backend gets as context: at most this many earlier turns, each answer cut to this length. */
export const HISTORY_TURNS = 6;
export const HISTORY_ANSWER_CHARS = 4000;
/** How many turns are kept in sessionStorage per account. */
export const STORED_TURNS = 20;

const storageKey = (accountId: number) => `bublex.ask.${accountId}`;

let nextId = 0;
export const newTurnId = () => `t${Date.now().toString(36)}-${(nextId++).toString(36)}`;

/** The answered turns before a new question, oldest first, capped for the request. */
export function buildHistory(turns: Turn[]): AskTurn[] {
  return turns
    .filter((t) => t.answer && !t.pending)
    .slice(-HISTORY_TURNS)
    .map((t) => ({ question: t.question, answer: (t.answer as AccountAnswer).answer.slice(0, HISTORY_ANSWER_CHARS) }));
}

/** A playbook result as a completed first turn, so follow-ups in Ask get it as history. */
export function playbookTurn(result: PlaybookResult): SeedTurn {
  const title = playbookLabel(result.skill);
  const request = result.request?.trim() || 'Apply to this account';
  return {
    question: `Playbook "${title}": ${request}`,
    answer: {
      question: request,
      answer: result.output,
      sources: { people: [], play_groups: [], notes: [], contacts: [], wiki_pages: result.wiki_pages ?? [] },
    },
    playbook: { title, request },
  };
}

/** The same seeded turn is already in the conversation, recent enough to still be sent as history. */
export function hasRecentSeed(turns: Turn[], seed: SeedTurn): boolean {
  return turns
    .filter((t) => t.answer && !t.pending)
    .slice(-HISTORY_TURNS)
    .some((t) => t.question === seed.question && t.answer?.answer === seed.answer.answer && t.playbook?.title === seed.playbook?.title);
}

function isTurn(x: unknown): x is Turn {
  const t = x as Turn;
  return !!t && typeof t.id === 'string' && typeof t.question === 'string'
    && (t.playbook === undefined || (typeof t.playbook?.title === 'string' && typeof t.playbook?.request === 'string'))
    && (t.answer === undefined || (typeof t.answer === 'object' && typeof t.answer?.answer === 'string' && !!t.answer.sources));
}

/** The stored conversation of the account; empty when there is none or storage is unavailable. */
export function loadTurns(accountId: number): Turn[] {
  try {
    const raw = window.sessionStorage.getItem(storageKey(accountId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isTurn).map((t) => ({ ...t, pending: undefined })).slice(-STORED_TURNS) : [];
  } catch {
    return [];
  }
}

/** Stores the finished turns (a turn still waiting would never complete after a reload). */
export function saveTurns(accountId: number, turns: Turn[]): void {
  try {
    const done = turns.filter((t) => !t.pending).slice(-STORED_TURNS);
    if (done.length) window.sessionStorage.setItem(storageKey(accountId), JSON.stringify(done));
    else window.sessionStorage.removeItem(storageKey(accountId));
  } catch {
    // Private window or blocked storage: the conversation just does not survive a reload.
  }
}

/** "a long question…" at a word boundary. */
export function shorten(text: string, max = 60): string {
  const t = text.trim().replace(/\s+/g, ' ');
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:!?]+$/, '')}…`;
}

/** Title and markdown body of the note that keeps the answered turns of the conversation. */
export function conversationNote(accountName: string, turns: Turn[], date: string): { title: string; content: string } {
  const answered = turns.filter((t) => t.answer && !t.pending);
  const blocks = answered.map((t) => `**Q:** ${t.question.trim()}\n\n${(t.answer as AccountAnswer).answer.trim()}`);
  return {
    title: `Ask · ${shorten(answered[0]?.question ?? 'conversation')}`,
    content: `Conversation about ${accountName} · ${date}\n\n${blocks.join('\n\n---\n\n')}\n\n---\nDrafted by the local model from what Bublex knows about ${accountName}. Check names before you act.`,
  };
}
