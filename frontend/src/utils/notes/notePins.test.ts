import { describe, expect, it } from 'vitest';
import { pinnedFirst, reorderUnpinned } from './notePins';

const note = (id: number, position: number, is_pinned = false) => ({ id, position, is_pinned });
const ids = (list: { id: number }[] | null) => list?.map(n => n.id);

describe('pinnedFirst', () => {
  it('splits the pinned items off and keeps the order of both parts', () => {
    const { pinned, rest } = pinnedFirst([note(1, 0), note(2, 1, true), note(3, 2), note(4, 3, true)], n => n.is_pinned);
    expect([ids(pinned), ids(rest)]).toEqual([[2, 4], [1, 3]]);
  });
});

describe('reorderUnpinned', () => {
  // what the list shows: pinned note 3 on top, although its own place is the third one
  const shown = [note(3, 2, true), note(1, 0), note(2, 1), note(4, 3)];

  it('moves a note among the others and leaves the pinned note at its own place', () => {
    expect(ids(reorderUnpinned(shown, 4, 1))).toEqual([4, 1, 3, 2]);
    expect(ids(reorderUnpinned(shown, 1, 4))).toEqual([2, 4, 3, 1]);
  });

  it('does nothing for a pinned or unknown note', () => {
    expect(reorderUnpinned(shown, 3, 1)).toBeNull();
    expect(reorderUnpinned(shown, 1, 99)).toBeNull();
  });
});
