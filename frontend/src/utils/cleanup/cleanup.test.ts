// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CleanupItem } from '../../services/api/cleanup.api';
import {
  addDaysIso, bulkActions, bulkIds, chunks, cleanupLabel, itemKey, mergePage, parseIgnored, pickGroup, rowsLabel,
  runsByAccount, serialiseIgnored, showingLabel, subtitle, undoPlan,
} from './cleanup';

const note = (id: number, account = 1, name = 'Acme'): CleanupItem => ({
  type: 'note', id, title: `Note ${id}`, account_id: account, account_name: name, detail: '',
  fix: { kind: 'assign_people', note_id: id, quick: true },
});
const late = (id: number, status: string, due: string): CleanupItem => ({
  type: 'activity', id, title: `Act ${id}`, account_id: 1, account_name: 'Acme', detail: '',
  fix: { kind: 'activity', activity_id: id, due_date: due, status, quick: true },
});

describe('ignored list', () => {
  it('round-trips and survives bad input', () => {
    const keys = new Set([itemKey('g', note(2)), itemKey('g', note(1))]);
    expect(parseIgnored(serialiseIgnored(keys))).toEqual(keys);
    expect(parseIgnored('not json')).toEqual(new Set());
    expect(parseIgnored('{"a":1}')).toEqual(new Set());
    expect(parseIgnored(null)).toEqual(new Set());
  });
  it('builds the same key as the server', () => {
    expect(itemKey('notes_without_people', note(7))).toBe('notes_without_people:note:7');
  });
});

describe('pickGroup', () => {
  const groups = [
    { id: 'overdue_activities' as const, total: 0, ignored: 0 },
    { id: 'notes_without_people' as const, total: 4, ignored: 0 },
    { id: 'people_without_title' as const, total: 0, ignored: 2 },
  ];
  it('keeps the wanted group while it has findings or ignored ones', () => {
    expect(pickGroup(groups, 'people_without_title')).toBe('people_without_title');
    expect(pickGroup(groups, 'notes_without_people')).toBe('notes_without_people');
  });
  it('falls back to the first group with findings, then to the first group', () => {
    expect(pickGroup(groups, 'overdue_activities')).toBe('notes_without_people');
    expect(pickGroup(groups, null)).toBe('notes_without_people');
    expect(pickGroup([{ id: 'unreadable_files', total: 0, ignored: 1 }], 'x')).toBe('unreadable_files');
    expect(pickGroup([], 'x')).toBeNull();
  });
});

describe('paging and grouping', () => {
  it('merges a page without repeating rows', () => {
    expect(mergePage([note(1), note(2)], [note(2), note(3)], 'g').map((i) => i.id)).toEqual([1, 2, 3]);
  });
  it('groups consecutive rows of one account', () => {
    const runs = runsByAccount([note(1, 1, 'A'), note(2, 1, 'A'), note(3, 2, 'B'), { ...note(4), account_id: null, account_name: null }]);
    expect(runs.map((r) => [r.accountId, r.items.length])).toEqual([[1, 2], [2, 1], [null, 1]]);
  });
  it('labels the footer', () => {
    expect(showingLabel(20, 315)).toBe('Showing 20 of 315');
    expect(showingLabel(7, 7)).toBe('All 7 shown');
    expect(rowsLabel(1)).toBe('1 finding');
    expect(rowsLabel(3, 'activity', 'activities')).toBe('3 activities');
  });
});

describe('bulk', () => {
  it('offers the actions of the group', () => {
    expect(bulkActions('overdue_activities', false)).toEqual(['done', 'week', 'archive', 'ignore']);
    expect(bulkActions('notes_without_people', false)).toEqual(['assign', 'ignore']);
    expect(bulkActions('duplicate_contacts', false)).toEqual(['ignore']);
    expect(bulkActions('overdue_activities', true)).toEqual(['restore']);
  });
  it('splits ids into chunks the endpoint accepts', () => {
    const ids = Array.from({ length: 450 }, (_, i) => i);
    expect(chunks(ids).map((c) => c.length)).toEqual([200, 200, 50]);
    expect(chunks([])).toEqual([]);
  });
  it('keeps only numeric ids', () => {
    expect(bulkIds([note(3), { ...note(4), id: 'f1' }])).toEqual([3]);
  });
  it('plans the undo per old status and per old due date', () => {
    const items = [late(1, 'open', '2026-12-01'), late(2, 'in_progress', '2026-12-01'), late(3, 'open', '2026-11-20'), note(9)];
    expect(undoPlan(items, 'status')).toEqual([{ value: 'open', ids: [1, 3] }, { value: 'in_progress', ids: [2] }]);
    expect(undoPlan(items, 'due_date')).toEqual([{ value: '2026-12-01', ids: [1, 2] }, { value: '2026-11-20', ids: [3] }]);
  });
});

describe('labels', () => {
  it('says what is waiting', () => {
    expect(subtitle({ count: 0, quick: 0 })).toMatch(/Nothing to tidy/);
    expect(subtitle({ count: 1, quick: 1 })).toBe('1 thing to tidy, 1 quick');
    expect(subtitle({ count: 5, quick: 3 })).toBe('5 things to tidy, 3 quick');
    expect(cleanupLabel(0)).toBe('Clean-up');
    expect(cleanupLabel(12)).toBe('Clean-up · 12');
  });
  it('adds days in local time', () => {
    expect(addDaysIso(new Date(2026, 11, 28), 7)).toBe('2027-01-04');
  });
});
