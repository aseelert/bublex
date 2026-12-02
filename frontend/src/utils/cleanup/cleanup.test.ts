// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CleanupGroup, CleanupItem } from '../../services/api/cleanup.api';
import { addDaysIso, buildView, cleanupLabel, itemKey, needsRefill, parseIgnored, serialiseIgnored, subtitle, summarise } from './cleanup';

const note = (id: number): CleanupItem => ({
  type: 'note', id, title: `Note ${id}`, account_id: 1, account_name: 'Acme', detail: '',
  fix: { kind: 'assign_people', note_id: id, quick: true },
});
const dup = (id: number): CleanupItem => ({
  type: 'customer', id, title: 'A = B', account_id: null, account_name: null, detail: '',
  fix: { kind: 'open_both', ids: [id, id + 1] },
});
const group = (over: Partial<CleanupGroup>): CleanupGroup => ({
  id: 'notes_without_people', label: 'Notes', hint: '', severity: 'medium', count: 3, truncated: false,
  items: [note(1), note(2), note(3)], ...over,
});

describe('ignored list', () => {
  it('round-trips and survives bad input', () => {
    const keys = new Set([itemKey('g', note(2)), itemKey('g', note(1))]);
    expect(parseIgnored(serialiseIgnored(keys))).toEqual(keys);
    expect(parseIgnored('not json')).toEqual(new Set());
    expect(parseIgnored('{"a":1}')).toEqual(new Set());
    expect(parseIgnored(null)).toEqual(new Set());
  });
});

describe('buildView', () => {
  it('subtracts fixed and ignored rows from the badge', () => {
    const g = group({});
    const ignored = new Set([itemKey(g.id, note(1))]);
    const fixed = new Set([itemKey(g.id, note(2))]);
    const [view] = buildView([g], ignored, fixed, false);
    expect(view.open).toBe(1);
    expect(view.rows.map((r) => r.id)).toEqual([3]);
    expect(view.ignored).toBe(1);
  });

  it('shows ignored rows again with "Show ignored" but keeps them out of the count', () => {
    const g = group({});
    const ignored = new Set([itemKey(g.id, note(1))]);
    const [view] = buildView([g], ignored, new Set(), true);
    expect(view.rows).toHaveLength(3);
    expect(view.open).toBe(2);
  });

  it('keeps the full count of a truncated group and drops empty groups', () => {
    const big = group({ count: 80, truncated: true });
    const [view] = buildView([big], new Set(), new Set([itemKey(big.id, note(1))]), false);
    expect(view.open).toBe(79);
    const allGone = group({ count: 1, items: [note(1)] });
    expect(buildView([allGone], new Set(), new Set([itemKey(allGone.id, note(1))]), false)).toEqual([]);
    expect(buildView([allGone], new Set([itemKey(allGone.id, note(1))]), new Set(), true)).toHaveLength(1);
  });
});

describe('summary', () => {
  it('counts quick fixes only for groups with a one-click fix', () => {
    const views = buildView([group({}), group({ id: 'duplicate_contacts', count: 2, items: [dup(1), dup(5)] })], new Set(), new Set(), false);
    expect(summarise(views)).toEqual({ count: 5, quick: 3 });
    expect(subtitle({ count: 5, quick: 3 })).toBe('5 things to tidy, 3 quick');
    expect(subtitle({ count: 1, quick: 1 })).toBe('1 thing to tidy, 1 quick');
    expect(subtitle({ count: 0, quick: 0 })).toMatch(/Nothing to tidy/);
  });
  it('labels the Today link', () => {
    expect(cleanupLabel(12)).toBe('Clean-up · 12');
    expect(cleanupLabel(0)).toBe('Clean-up');
    expect(cleanupLabel(null)).toBe('Clean-up');
  });
});

describe('helpers', () => {
  it('adds days in local time', () => {
    expect(addDaysIso(new Date(2026, 11, 28, 23, 30), 7)).toBe('2027-01-04');
  });
  it('asks for a refill only when rows were cut and few are left', () => {
    expect(needsRefill(group({ truncated: true }), 2)).toBe(true);
    expect(needsRefill(group({ truncated: true }), 20)).toBe(false);
    expect(needsRefill(group({ truncated: false }), 0)).toBe(false);
  });
});
