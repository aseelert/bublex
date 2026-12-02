import { describe, expect, it } from 'vitest';
import { canMerge, defaultMergeTarget, deleteConfirmed, germanDate, mergeToast, movedParts, orderForMerge } from './noteMerge';

const n = (id: number, due_date: string | undefined, created_at: string) => ({ id, due_date, created_at });

describe('noteMerge helpers', () => {
  const notes = [n(1, '2026-01-05', '2026-01-06T10:00:00'), n(2, '2026-03-09', '2026-01-01T10:00:00'), n(3, undefined, '2026-02-07T08:00:00')];

  it('orders newest first by meeting date, else created', () => {
    expect(orderForMerge(notes).map(x => x.id)).toEqual([2, 3, 1]);
  });
  it('picks the newest as default target, higher id wins a tie', () => {
    expect(defaultMergeTarget(notes)).toBe(2);
    expect(defaultMergeTarget([n(4, '2026-01-01', ''), n(5, '2026-01-01', '')])).toBe(5);
    expect(defaultMergeTarget([])).toBeNull();
  });
  it('formats German dates', () => {
    expect(germanDate('2026-03-09')).toBe('09.03.2026');
    expect(germanDate('2026-03-09T10:11:12Z')).toBe('09.03.2026');
    expect(germanDate(undefined)).toBe('');
  });
  it('limits the selection to 2-20', () => {
    expect([1, 2, 20, 21].map(canMerge)).toEqual([false, true, true, false]);
  });
  it('needs the word delete typed', () => {
    expect(deleteConfirmed(' Delete ')).toBe(true);
    expect(deleteConfirmed('del')).toBe(false);
  });
  it('shows only non-zero counts with singular/plural', () => {
    expect(movedParts({ files: 1, activities: 0, opportunities: 2, links: 0, people: 0, customers: 0, tags: 1 }))
      .toEqual([{ label: 'file', count: 1 }, { label: 'opportunities', count: 2 }, { label: 'tag', count: 1 }]);
  });
  it('words the toast by what happened to the originals', () => {
    expect(mergeToast(3, 'archive')).toContain('restored');
    expect(mergeToast(3, 'delete')).toContain('deleted');
    expect(mergeToast(3, 'keep')).toBe('Merged 3 notes into one.');
  });
});
