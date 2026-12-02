import { describe, expect, it } from 'vitest';
import { clearActiveNote, getActiveNote, noteContextLine, setActiveNote, withNoteContext } from './activeNote';

describe('active note', () => {
  it('is set and cleared only by the same note', () => {
    setActiveNote({ id: 1, title: 'A' });
    setActiveNote({ id: 2, title: 'B' });
    clearActiveNote(1);
    expect(getActiveNote()?.id).toBe(2);
    clearActiveNote(2);
    expect(getActiveNote()).toBeNull();
  });

  it('builds the context line with id, title and account', () => {
    const line = noteContextLine({ id: 136, title: 'Data  Quality\nTool', accountName: 'Acme' });
    expect(line).toBe('[Context: I am looking at note #136 "Data Quality Tool" (account Acme). "This note", "the note" or "here" means note #136.]');
  });

  it('puts the context in front of the question only when a note is attached', () => {
    expect(withNoteContext('Add Julius', null)).toBe('Add Julius');
    expect(withNoteContext('Add Julius', { id: 5, title: 'X' })).toMatch(/^\[Context: .*#5.*\]\n\nAdd Julius$/);
  });
});
