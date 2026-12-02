import { localToday } from './shared';

export { localToday };
/**
 * The "Add activities" form: one PreSales Loop ledger entry at a time, same format and rules as the backend's
 * activity import (backend/app/services/activity_import.py: TYPES, OUTCOMES, ROLES, check()).
 */

export const ACTIVITY_TYPES = ['discovery', 'workshop', 'demo', 'poc', 'deal', 'event', 'outreach', 'request', 'asset', 'enablement', 'feedback', 'internal'] as const;
export const ACTIVITY_OUTCOMES = ['open', 'held', 'next_step', 'qualified', 'disqualified', 'accepted', 'built', 'done', 'won', 'lost', 'stopped'] as const;
export const ACTIVITY_ROLES = ['lead', 'support', 'speaker', 'organiser', 'co-host', 'attendee'] as const;

/** Outcomes that look ahead, so the form offers a next step and a due date. */
export const OUTCOMES_WITH_DUE: readonly string[] = ['open', 'next_step'];

/** Label for an outcome in the select: next_step reads "next step". */
export const outcomeLabel = (o: string): string => o.replace(/_/g, ' ');

export interface ActivityDraft {
  date: string;
  account: string;
  title: string;
  type: string;
  outcome: string;
  role: string;
  notes: string;
  next_step: string;
  due: string;
}

/** One entry as the import endpoint reads it; empty optional fields are left out. */
export interface ActivityEntry {
  date: string;
  account: string;
  title: string;
  type: string;
  outcome: string;
  role?: string;
  notes?: string;
  next_step?: string;
  due?: string;
}

export type DraftErrors = Partial<Record<'date' | 'account' | 'title' | 'due', string>>;


const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function emptyDraft(today: string = localToday()): ActivityDraft {
  return { date: today, account: '', title: '', type: 'discovery', outcome: 'held', role: '', notes: '', next_step: '', due: '' };
}

export const showsDue = (outcome: string): boolean => OUTCOMES_WITH_DUE.includes(outcome);

/** The backend's check() on the client, plus: due must not be before the date. Only fields with a problem are set. */
export function validateDraft(d: ActivityDraft): DraftErrors {
  const errors: DraftErrors = {};
  if (!DAY.test(d.date)) errors.date = 'Date must be YYYY-MM-DD';
  if (!d.account.trim()) errors.account = 'Account is missing';
  if (!d.title.trim()) errors.title = 'Title is missing';
  if (showsDue(d.outcome) && d.due) {
    if (!DAY.test(d.due)) errors.due = 'Due must be YYYY-MM-DD';
    else if (DAY.test(d.date) && d.due < d.date) errors.due = 'Due cannot be before the date';
  }
  return errors;
}

export function toEntry(d: ActivityDraft): ActivityEntry {
  const e: ActivityEntry = { date: d.date, account: d.account.trim(), title: d.title.trim(), type: d.type, outcome: d.outcome };
  if (d.role) e.role = d.role;
  if (d.notes.trim()) e.notes = d.notes.trim();
  if (showsDue(d.outcome)) {
    if (d.next_step.trim()) e.next_step = d.next_step.trim();
    if (d.due) e.due = d.due;
  }
  return e;
}

/** After "Add to list": keep date, account, type (and outcome, role) for the next entry; clear the rest. */
export function nextDraft(d: ActivityDraft): ActivityDraft {
  return { ...d, title: '', notes: '', next_step: '', due: '' };
}
