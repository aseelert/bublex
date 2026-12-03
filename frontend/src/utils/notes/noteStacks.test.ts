// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildStackItems, initialSort, wouldLoop } from './noteStacks';

const n = (id: number) => ({ id });
const s = (id: number, top: number, under: number, type = 'stacked') => ({ id, source_note_id: top, target_note_id: under, link_type: type });

describe('buildStackItems', () => {
  it('leaves notes without stacked links alone (follows and related are not stacks)', () => {
    expect(buildStackItems([n(1), n(2)], [s(1, 1, 2, 'follows')])).toEqual([{ type: 'single', note: n(1) }, { type: 'single', note: n(2) }]);
  });

  it('shows a stack once, at the place of its top note, the latest stacked note directly below', () => {
    // list order (newest created first): 5, 4, 3, 2, 1 ; 3 is the top, 5 and 1 are under it, 2 under 5
    const items = buildStackItems([n(5), n(4), n(3), n(2), n(1)], [s(10, 3, 1), s(11, 3, 5), s(12, 5, 2)]);
    expect(items.map(i => (i.type === 'single' ? i.note.id : `S${i.head.id}`))).toEqual([4, 'S3']);
    const stack = items[1];
    if (stack.type !== 'stack') throw new Error('stack expected');
    expect(stack.entries.map(e => [e.note.id, e.depth, e.parentId])).toEqual([[5, 1, 3], [2, 2, 5], [1, 1, 3]]);
  });

  it('a note moved to another stack only appears there, and a link to a note not loaded is ignored', () => {
    const items = buildStackItems([n(1), n(2), n(3)], [s(1, 1, 3), s(2, 2, 3), s(3, 99, 1)]);
    expect(items.map(i => (i.type === 'single' ? i.note.id : `S${i.head.id}:${i.entries.map(e => e.note.id)}`))).toEqual([1, 'S2:3']);
  });

  it('survives a loop in bad data', () => {
    const items = buildStackItems([n(1), n(2)], [s(1, 1, 2), s(2, 2, 1)]);
    expect(items.length).toBe(1);
  });
});

describe('wouldLoop', () => {
  it('refuses a note under itself or under its own stack', () => {
    const links = [s(1, 1, 2), s(2, 2, 3)];
    expect(wouldLoop(1, 1, links)).toBe(true);
    expect(wouldLoop(1, 3, links)).toBe(true);
    expect(wouldLoop(3, 1, links)).toBe(false);
    expect(wouldLoop(4, 2, links)).toBe(false);
  });
});

describe('initialSort', () => {
  it('starts with created and turns an old updated or custom into created once', () => {
    expect(initialSort(null, null)).toBe('created');
    expect(initialSort('custom', null)).toBe('created');
    expect(initialSort('custom', '1')).toBe('created'); // saved before this change
    expect(initialSort('updated', '1')).toBe('created');
    expect(initialSort('created', null)).toBe('created');
  });
  it('keeps a choice made after the switch', () => {
    expect(initialSort('custom', '2')).toBe('custom');
    expect(initialSort('updated', '2')).toBe('updated');
    expect(initialSort('created', '2')).toBe('created');
  });
});
