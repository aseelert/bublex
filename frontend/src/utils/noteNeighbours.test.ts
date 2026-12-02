import { describe, expect, it } from 'vitest';
import { neighboursOf, summaryParts, visibleRows, hasNeighbours, type LinkLite } from './noteNeighbours';

const link = (id: number, s: number, t: number, type: string): LinkLite => ({
  id, source_note_id: s, target_note_id: t, link_type: type, source_note_title: `N${s}`, target_note_title: `N${t}`,
});

describe('neighboursOf', () => {
  it('puts the earlier note up and the later note down', () => {
    const links = [link(1, 1, 2, 'follows'), link(2, 2, 3, 'blocks')];
    const n = neighboursOf(2, links);
    expect(n.up).toEqual([{ noteId: 1, title: 'N1', kind: 'follows', verb: 'Follows' }]);
    expect(n.down).toEqual([{ noteId: 3, title: 'N3', kind: 'blocks', verb: 'Blocks' }]);
    expect(n.also).toEqual([]);
  });

  it('words references from the centre point of view', () => {
    const links = [link(1, 5, 2, 'references'), link(2, 2, 6, 'references')];
    const n = neighboursOf(2, links);
    expect(n.up[0].verb).toBe('References');
    expect(n.down[0].verb).toBe('Referenced by');
  });

  it('puts related and duplicate links into also, whatever the direction', () => {
    const n = neighboursOf(2, [link(1, 2, 3, 'related'), link(2, 4, 2, 'duplicate')]);
    expect(n.also.map(x => x.noteId)).toEqual([3, 4]);
    expect(n.up).toEqual([]);
  });

  it('ignores links of other notes, self links and repeated neighbours', () => {
    const n = neighboursOf(2, [link(1, 7, 8, 'follows'), link(2, 2, 2, 'related'), link(3, 1, 2, 'follows'), link(4, 1, 2, 'follows')]);
    expect(n.up).toHaveLength(1);
    expect(hasNeighbours(neighboursOf(9, []))).toBe(false);
  });

  it('treats an unknown type as related', () => {
    expect(neighboursOf(1, [link(1, 1, 2, 'weird')]).also[0].kind).toBe('related');
  });
});

describe('summaryParts and visibleRows', () => {
  it('counts the bands', () => {
    const n = neighboursOf(2, [link(1, 1, 2, 'follows'), link(2, 2, 3, 'follows'), link(3, 2, 4, 'blocks'), link(4, 2, 5, 'related')]);
    const s = summaryParts(n);
    expect(s.up?.title).toBe('N1');
    expect(s.down).toBe(2);
    expect(s.also).toBe(1);
  });

  it('shows two rows and a +n', () => {
    expect(visibleRows([1, 2, 3, 4], 2, false)).toEqual({ shown: [1, 2], hidden: 2 });
    expect(visibleRows([1, 2, 3, 4], 2, true)).toEqual({ shown: [1, 2, 3, 4], hidden: 0 });
    expect(visibleRows([1, 2], 2, false).hidden).toBe(0);
  });
});
