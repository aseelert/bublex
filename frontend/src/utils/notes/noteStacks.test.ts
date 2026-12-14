// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildRelatedStackItems, buildStackItems, initialSort, relationCounts, relationLabel, wouldLoop } from './noteStacks';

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
  it('defaults to created and keeps a saved custom or updated (the old value is migrated by utils/storage.ts)', () => {
    expect(initialSort(null)).toBe('created');
    expect(initialSort('created')).toBe('created');
    expect(initialSort('custom')).toBe('custom');
    expect(initialSort('updated')).toBe('updated');
    expect(initialSort('nonsense')).toBe('created');
  });
});

describe('buildRelatedStackItems (flag "Related-note stacks")', () => {
  const shape = (items: ReturnType<typeof buildRelatedStackItems<{ id: number }>>) =>
    items.map(i => (i.type === 'single' ? i.note.id : `${i.related ? 'R' : 'S'}${i.head.id}`));

  it('is exactly buildStackItems when there are only stacked links', () => {
    const notes = [n(5), n(4), n(3), n(2), n(1)];
    const links = [s(10, 3, 1), s(11, 3, 5)];
    expect(buildRelatedStackItems(notes, links)).toEqual(buildStackItems(notes, links));
  });

  it('groups linked notes at the place of the first one and hangs each note on the note it was reached from', () => {
    // list: 6, 5, 4, 3, 2, 1 ; 1 follows 4 (source 4 -> target 1), 4 related to 2, 3 is alone, 6 is alone
    const items = buildRelatedStackItems([n(6), n(5), n(4), n(3), n(2), n(1)], [s(20, 4, 1, 'follows'), s(21, 4, 2, 'related'), s(22, 5, 4, 'blocks')]);
    expect(shape(items)).toEqual([6, 'R5', 3]);
    const group = items[1];
    if (group.type !== 'stack') throw new Error('group expected');
    expect(group.id).toBe('related-5');
    expect(group.entries.map(e => [e.note.id, e.depth, e.parentId, e.relation?.label])).toEqual([
      [4, 1, 5, 'blocked by'],
      [2, 2, 4, 'related to'],
      [1, 2, 4, 'follows'],
    ]);
  });

  it('keeps a stack inside a related group: notes under a note come first and can be taken out', () => {
    // 3 is the top of a stack with 1 under it; 3 is related to 2
    const items = buildRelatedStackItems([n(3), n(2), n(1)], [s(30, 3, 1), s(31, 2, 3, 'related')]);
    expect(shape(items)).toEqual(['R3']);
    const group = items[0];
    if (group.type !== 'stack') throw new Error('group expected');
    expect(group.entries.map(e => [e.note.id, e.relation?.label, e.relation?.under])).toEqual([[1, 'under', true], [2, 'related to', false]]);
    expect(relationCounts(group.entries)).toEqual([{ type: 'related', count: 1 }, { type: 'stacked', count: 1 }]);
  });

  it('ignores links to notes that are not in the list and survives loops', () => {
    const items = buildRelatedStackItems([n(2), n(1)], [s(40, 2, 9, 'related'), s(41, 1, 2, 'follows'), s(42, 2, 1, 'related')]);
    expect(shape(items)).toEqual(['R2']);
    if (items[0].type !== 'stack') throw new Error('group expected');
    expect(items[0].entries).toHaveLength(1);
  });

  it('words a link from the side of the note under its parent', () => {
    expect(relationLabel(s(1, 4, 1, 'follows'), 1)).toBe('follows');
    expect(relationLabel(s(1, 4, 1, 'follows'), 4)).toBe('followed by');
    expect(relationLabel(s(1, 4, 1, 'duplicate'), 4)).toBe('duplicate of');
    expect(relationLabel(s(1, 4, 1), 1)).toBe('under');
    expect(relationLabel(s(1, 4, 1), 4)).toBe('above');
  });
});
