// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  displayTotal,
  fetchAllNotePages,
  fetchAllRows,
  fetchNotePages,
  hasMoreNotes,
  loadMoreLabel,
  mergeNotePages,
  parseTotalCount,
  reloadTarget,
  remainingNotes,
  type PageResult,
} from './notePaging';

const notes = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => ({ id: from + i + 1 }));

/** A fake server holding `count` notes; records the calls made. */
function server(count: number, reportTotal = true) {
  const all = notes(0, count);
  const calls: Array<[number, number]> = [];
  const fetchPage = async (skip: number, limit: number): Promise<PageResult<{ id: number }>> => {
    calls.push([skip, limit]);
    return { items: all.slice(skip, skip + limit), total: reportTotal ? count : null };
  };
  return { fetchPage, calls };
}

describe('parseTotalCount', () => {
  it('reads numbers and numeric strings', () => {
    expect(parseTotalCount('120')).toBe(120);
    expect(parseTotalCount(' 7 ')).toBe(7);
    expect(parseTotalCount(0)).toBe(0);
  });
  it('returns null for a missing or broken header', () => {
    expect(parseTotalCount(undefined)).toBeNull();
    expect(parseTotalCount(null)).toBeNull();
    expect(parseTotalCount('')).toBeNull();
    expect(parseTotalCount('abc')).toBeNull();
    expect(parseTotalCount('-3')).toBeNull();
  });
});

describe('mergeNotePages', () => {
  it('appends new notes and ignores ones already loaded', () => {
    const merged = mergeNotePages(notes(0, 3), [{ id: 3 }, { id: 4 }]);
    expect(merged.map(n => n.id)).toEqual([1, 2, 3, 4]);
  });
  it('returns the same array when nothing is new', () => {
    const existing = notes(0, 2);
    expect(mergeNotePages(existing, [])).toBe(existing);
    expect(mergeNotePages(existing, [{ id: 1 }])).toBe(existing);
  });
});

describe('hasMoreNotes / remainingNotes / labels', () => {
  it('uses the total when it is known', () => {
    expect(hasMoreNotes(50, 120, 50, 50)).toBe(true);
    expect(hasMoreNotes(120, 120, 20, 50)).toBe(false);
    expect(remainingNotes(50, 120)).toBe(70);
    expect(remainingNotes(130, 120)).toBe(0);
  });
  it('falls back to a full last page when the total is unknown', () => {
    expect(hasMoreNotes(50, null, 50, 50)).toBe(true);
    expect(hasMoreNotes(70, null, 20, 50)).toBe(false);
    expect(remainingNotes(50, null)).toBe(0);
  });
  it('formats the control and the badge', () => {
    expect(loadMoreLabel(70)).toBe('Load more (70 remaining)');
    expect(loadMoreLabel(0)).toBe('Load more');
    expect(displayTotal(50, 120)).toBe(120);
    expect(displayTotal(50, null)).toBe(50);
    expect(displayTotal(130, 120)).toBe(130);
  });
  it('keeps an extended list from shrinking on reload', () => {
    expect(reloadTarget(10)).toBe(50);
    expect(reloadTarget(150)).toBe(150);
  });
});

describe('fetchNotePages', () => {
  it('loads the first page and reports what is left', async () => {
    const s = server(120);
    const r = await fetchNotePages(s.fetchPage, { want: 50 });
    expect(r.items).toHaveLength(50);
    expect(r.total).toBe(120);
    expect(r.hasMore).toBe(true);
    expect(s.calls).toEqual([[0, 50]]);
  });

  it('continues after what is already loaded and ends cleanly', async () => {
    const s = server(120);
    const first = await fetchNotePages(s.fetchPage, { want: 50 });
    const second = await fetchNotePages(s.fetchPage, { want: 50, existing: first.items });
    const third = await fetchNotePages(s.fetchPage, { want: 50, existing: second.items });
    expect(second.items).toHaveLength(100);
    expect(third.items).toHaveLength(120);
    expect(third.hasMore).toBe(false);
    expect(third.items.map(n => n.id)).toEqual(notes(0, 120).map(n => n.id));
  });

  it('collects everything across pages of at most 200', async () => {
    const s = server(450);
    const r = await fetchAllNotePages(s.fetchPage);
    expect(r.items).toHaveLength(450);
    expect(r.hasMore).toBe(false);
    expect(s.calls).toEqual([[0, 200], [200, 200], [400, 200]]);
  });

  it('stops on an empty page even if the server reports no total', async () => {
    const s = server(100, false);
    const r = await fetchAllNotePages(s.fetchPage);
    expect(r.items).toHaveLength(100);
    expect(r.total).toBeNull();
    expect(r.hasMore).toBe(false);
  });

  it('handles an empty account', async () => {
    const s = server(0);
    const r = await fetchAllNotePages(s.fetchPage);
    expect(r.items).toEqual([]);
    expect(r.hasMore).toBe(false);
  });

  it('does not duplicate notes when the list shifts between pages', async () => {
    const pages: Array<PageResult<{ id: number }>> = [
      { items: notes(0, 3), total: 6 },
      { items: [{ id: 3 }, { id: 4 }, { id: 5 }], total: 6 }, // note 3 moved to the next page
      { items: [{ id: 6 }], total: 6 },
    ];
    let i = 0;
    const r = await fetchAllNotePages(async () => pages[Math.min(i++, pages.length - 1)]);
    expect(r.items.map(n => n.id)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('fetchAllRows', () => {
  it('pages through an endpoint without a total until a short page', async () => {
    const all = notes(0, 230);
    const calls: Array<[number, number]> = [];
    const rows = await fetchAllRows(async (skip, limit) => {
      calls.push([skip, limit]);
      return all.slice(skip, skip + limit);
    });
    expect(rows).toHaveLength(230);
    expect(calls).toEqual([[0, 200], [200, 200]]);
  });

  it('needs one request for a short list', async () => {
    let n = 0;
    const rows = await fetchAllRows(async () => { n++; return notes(0, 3); });
    expect(rows).toHaveLength(3);
    expect(n).toBe(1);
  });
});
