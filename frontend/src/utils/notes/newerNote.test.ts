import { expect, it } from 'vitest';
import type { Note } from '../../types';
import { newerNote } from './newerNote';

const note = (id: number, updated_at: string) => ({ id, updated_at }) as Note;

it('keeps the shown note only when it is a later version of the loaded one', () => {
  const old = note(1, '2026-12-23T10:00:00');
  const later = note(1, '2026-12-23T10:00:05.120000');
  expect(newerNote(later, old)).toBe(later);
  expect(newerNote(old, later)).toBe(later);
  expect(newerNote(note(2, '2026-12-24T10:00:00'), old)).toBe(old);
  expect(newerNote(null, old)).toBe(old);
});
