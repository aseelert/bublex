// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildRelatedStackItems, buildStackItems, initialSort, lineRepeatsThread, relationCounts, relationLabel, threadPairs, wouldLoop } from './noteStacks';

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

  it('never groups notes of two accounts, even when a strong link joins them', () => {
    const a = (id: number, account_id: number) => ({ id, account_id });
    const items = buildRelatedStackItems([a(3, 1), a(2, 2), a(1, 1)], [s(30, 3, 2, 'follows'), s(31, 3, 1, 'follows')]);
    expect(shape(items)).toEqual(['R3', 2]);
  });

  it('groups only direct neighbours: one step up or down, never a chain of chains', () => {
    // list: 6, 5, 4, 3, 2, 1 ; 4 -> 1 follows, 4 -> 2 duplicate, 5 blocks 4 ; 3 alone, 6 alone
    const items = buildRelatedStackItems([n(6), n(5), n(4), n(3), n(2), n(1)], [s(20, 4, 1, 'follows'), s(21, 4, 2, 'duplicate'), s(22, 5, 4, 'blocks')]);
    // 4 has the most direct links: it is the centre, with 5, 2 and 1 one step away; the group sits where 5 is
    expect(shape(items)).toEqual([6, 'R4', 3]);
    const group = items[1];
    if (group.type !== 'stack') throw new Error('group expected');
    expect(group.entries.map(e => [e.note.id, e.depth, e.parentId])).toEqual([[5, 1, 4], [2, 1, 4], [1, 1, 4]]);
    expect(relationCounts(group.entries)).toEqual([{ type: 'follows', count: 1 }, { type: 'blocks', count: 1 }, { type: 'duplicate', count: 1 }]);
  });

  it('a chain a -> b -> c -> d becomes pairs, not one long stack', () => {
    const items = buildRelatedStackItems([n(4), n(3), n(2), n(1)], [s(1, 4, 3, 'follows'), s(2, 3, 2, 'follows'), s(3, 2, 1, 'follows')]);
    // 3 is the first note with two neighbours: 4 and 2 sit with it; 1 is two steps away, so it stays a card
    expect(shape(items)).toEqual(['R3', 1]);
    items.forEach(i => { if (i.type === 'stack') expect(i.entries.every(e => e.depth === 1)).toBe(true); });
  });

  it('leaves stacks made by hand exactly as they are', () => {
    const notes = [n(3), n(2), n(1)];
    const links = [s(30, 3, 1), s(31, 3, 2, 'follows')];
    const items = buildRelatedStackItems(notes, links);
    expect(items).toEqual(buildStackItems(notes, links));
  });

  it('does not group by the loose links related and references', () => {
    const notes = [n(3), n(2), n(1)];
    const links = [s(50, 3, 2, 'related'), s(51, 2, 1, 'references')];
    expect(buildRelatedStackItems(notes, links)).toEqual(buildStackItems(notes, links));
  });

  it('ignores links to notes that are not in the list and survives loops', () => {
    const items = buildRelatedStackItems([n(2), n(1)], [s(40, 2, 9, 'follows'), s(41, 1, 2, 'follows'), s(42, 2, 1, 'blocks')]);
    expect(shape(items)).toEqual(['R2']);
    if (items[0].type !== 'stack') throw new Error('group expected');
    expect(items[0].entries).toHaveLength(1);
  });

  it('knows when the line under a card only repeats the thread', () => {
    const items = buildRelatedStackItems([n(3), n(2), n(1)], [s(60, 3, 2, 'follows'), s(61, 2, 1, 'follows')]);
    if (items[0].type !== 'stack') throw new Error('group expected');
    const pairs = threadPairs(items[0].entries);
    expect(lineRepeatsThread(2, [3, 1], pairs)).toBe(true);   // parent and child: nothing new
    expect(lineRepeatsThread(1, [2, 9], pairs)).toBe(false);  // 9 is linked another way (e.g. related)
    expect(lineRepeatsThread(3, [1], pairs)).toBe(false);     // a link the thread does not show
    expect(lineRepeatsThread(3, [], pairs)).toBe(false);
  });

  it('words a link from the side of the note under its parent', () => {
    expect(relationLabel(s(1, 4, 1, 'follows'), 1)).toBe('follows');
    expect(relationLabel(s(1, 4, 1, 'follows'), 4)).toBe('followed by');
    expect(relationLabel(s(1, 4, 1, 'duplicate'), 4)).toBe('duplicate of');
    expect(relationLabel(s(1, 4, 1), 1)).toBe('under');
    expect(relationLabel(s(1, 4, 1), 4)).toBe('above');
  });
});
