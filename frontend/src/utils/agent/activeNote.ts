/**
 * The note that is open on screen, so the assistant can offer to talk about it ("Bubble with this note?").
 * NoteContentPanel publishes it; AgentChat reads it. Only the id, the title and the account name are kept,
 * never the text, so a sensitive note does not leak through here.
 */
import { useSyncExternalStore } from 'react';

export interface ActiveNote {
  id: number;
  title: string;
  accountName?: string;
}

let current: ActiveNote | null = null;
const listeners = new Set<() => void>();

export function setActiveNote(note: ActiveNote | null): void {
  if (note === current || (note && current && note.id === current.id && note.title === current.title && note.accountName === current.accountName)) return;
  current = note;
  listeners.forEach((l) => l());
}

/** Clear only if the given note is still the active one (a newer panel may have taken over). */
export function clearActiveNote(id: number): void {
  if (current?.id === id) setActiveNote(null);
}

export function getActiveNote(): ActiveNote | null {
  return current;
}

export function useActiveNote(): ActiveNote | null {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => current,
    () => null,
  );
}

/** The line put in front of the first question so the model knows which note "this note" is. */
export function noteContextLine(note: ActiveNote): string {
  const title = note.title.replace(/\s+/g, ' ').trim() || 'Untitled';
  const account = note.accountName ? ` (account ${note.accountName})` : '';
  return `[Context: I am looking at note #${note.id} "${title}"${account}. "This note", "the note" or "here" means note #${note.id}.]`;
}

/** The question as it goes to the model: with the note context in front, when a note is attached. */
export function withNoteContext(message: string, note: ActiveNote | null): string {
  return note ? `${noteContextLine(note)}\n\n${message}` : message;
}
