import { describe, expect, it } from 'vitest';
import { paneBefore, paneOf } from './phonePane';

describe('phone pane', () => {
  it('opens what a link names', () => {
    expect(paneOf(null, '?account=1&note=7')).toBe('note');
    expect(paneOf(null, '?note=7')).toBe('note');
    expect(paneOf(null, '?account=1')).toBe('notes');
    expect(paneOf(null, '')).toBe('accounts');
  });
  it('keeps the pane of the history entry although the address names a selected note', () => {
    expect(paneOf({ pane: 'notes' }, '?account=1&note=7')).toBe('notes');
  });
  it('goes back from the note to the notes to the accounts', () => {
    expect([paneBefore('note'), paneBefore('notes'), paneBefore('accounts')]).toEqual(['notes', 'accounts', null]);
  });
});
