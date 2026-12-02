/**
 * Promises tracker helpers (pure, no network): the "You owe / They owe" split of activities, a cheap check
 * whether a note text is worth a promise search, and the payload that turns a reviewed promise into an activity.
 */
import type { ActionItem, ActionItemCreate } from '../../types';

/** One commitment found in a note (shape of POST /api/ai/notes/{id}/promises). */
export interface PromiseSuggestion {
  text: string;
  owner_side: 'ours' | 'customer';
  owner_name: string | null;
  person_id: number | null;
  customer_id: number | null;
  due_date: string | null;
  source_quote: string;
  source: 'checkbox' | 'next_steps' | 'ai';
}

/** A row of the review card: the suggestion plus what the user edited. */
export interface PromiseRow {
  key: number;
  selected: boolean;
  text: string;
  side: 'ours' | 'customer';
  personId: number | null;
  customerId: number | null;
  dueDate: string;
  quote: string;
}

const isOpen = (i: ActionItem) => i.status !== 'completed' && i.status !== 'cancelled' && !i.is_archived;

/** Open activity owed by the customer side: a customer contact is assigned and nobody on our team is. */
export function isWaitingOnCustomer(item: ActionItem): boolean {
  return isOpen(item) && (item.assigned_customers ?? []).length > 0 && (item.assigned_persons ?? []).length === 0;
}

/** Open activity owed by our team: at least one internal person is assigned. */
export function isOwedByUs(item: ActionItem): boolean {
  return isOpen(item) && (item.assigned_persons ?? []).length > 0;
}

/** "You owe" / "They owe" counts over the open, non-archived activities. */
export function owedSplit(items: ActionItem[]): { ours: number; theirs: number } {
  let ours = 0;
  let theirs = 0;
  for (const item of items) {
    if (isOwedByUs(item)) ours += 1;
    else if (isWaitingOnCustomer(item)) theirs += 1;
  }
  return { ours, theirs };
}

const STEPS_HEADING = /^\s{0,3}(?:#{1,6}\s*|\*\*|__)?\s*(next\s*steps?|n[aä]chste\s*schritte?|action\s*items?|to-?dos?|aufgaben|ma(?:ß|ss)nahmen|offene\s*punkte|follow-?\s*ups?)\b/im;

/** Cheap check before asking the server: open checkboxes or a next-steps heading in the text. */
export function mightHavePromises(content: string | null | undefined): boolean {
  if (!content) return false;
  return /^\s*[-*+]\s*\[ \]\s+\S/m.test(content) || STEPS_HEADING.test(content);
}

/** Review rows for the card; everything starts selected. */
export function toRows(promises: PromiseSuggestion[]): PromiseRow[] {
  return promises.map((p, key) => ({
    key,
    selected: true,
    text: p.text,
    side: p.customer_id ? 'customer' : p.person_id ? 'ours' : p.owner_side,
    personId: p.person_id,
    customerId: p.customer_id,
    dueDate: p.due_date ?? '',
    quote: p.source_quote,
  }));
}

/** The activity to create for a reviewed row: ours goes to the person, theirs to the customer contact. */
export function rowToActivity(row: PromiseRow, accountId: number, noteId: number): ActionItemCreate {
  const ours = row.side === 'ours';
  const person = ours && row.personId ? [row.personId] : [];
  const customer = !ours && row.customerId ? [row.customerId] : [];
  return {
    account_id: accountId,
    note_ids: [noteId],
    title: row.text.trim().slice(0, 200),
    description: row.quote && row.quote.trim() !== row.text.trim() ? row.quote.trim() : undefined,
    assigned_person_ids: person,
    customer_ids: customer,
    due_date: row.dueDate || null,
  };
}

/** 2026-12-04 -> 04.12.2026 */
export function formatDe(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}
