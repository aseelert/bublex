// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { fromAccountViewFilters, isViewActive, parseLegacyPresets, toAccountViewFilters } from './savedViews';

describe('toAccountViewFilters', () => {
  it('stores only what is set', () => {
    expect(toAccountViewFilters({ personIds: [], search: '', onlyWithNotes: false })).toEqual({});
    expect(toAccountViewFilters({ personIds: [4], search: '  ber ', onlyWithNotes: true })).toEqual({
      person_ids: [4],
      search: 'ber',
      only_with_notes: true,
    });
  });
});

describe('fromAccountViewFilters', () => {
  it('maps stored keys back to menu filters', () => {
    expect(fromAccountViewFilters({ person_ids: [4, 6], search: 'x', only_with_notes: true })).toEqual({
      personIds: [4, 6],
      search: 'x',
      onlyWithNotes: true,
    });
  });

  it('still loads a view saved with the old single person_id', () => {
    expect(fromAccountViewFilters({ person_id: 4, search: 'x', only_with_notes: true })).toEqual({
      personIds: [4],
      search: 'x',
      onlyWithNotes: true,
    });
    // both keys: merged without duplicates
    expect(fromAccountViewFilters({ person_id: 4, person_ids: [4, 5] }).personIds).toEqual([4, 5]);
  });

  it('drops people that no longer exist', () => {
    expect(fromAccountViewFilters({ person_id: 4 }, new Set([1, 2])).personIds).toEqual([]);
    expect(fromAccountViewFilters({ person_id: 2 }, new Set([1, 2])).personIds).toEqual([2]);
    expect(fromAccountViewFilters({ person_ids: [1, 4, 2] }, new Set([1, 2])).personIds).toEqual([1, 2]);
  });

  it('ignores malformed values', () => {
    expect(fromAccountViewFilters({ person_id: '4', person_ids: 'all', search: 7, only_with_notes: 'yes' })).toEqual({
      personIds: [],
      search: '',
      onlyWithNotes: false,
    });
  });
});

describe('isViewActive', () => {
  const view = { person_id: 4, only_with_notes: true };
  it('matches the same filters regardless of spacing', () => {
    expect(isViewActive(view, { personIds: [4], search: ' ', onlyWithNotes: true })).toBe(true);
  });
  it('matches the same people in any order, for old and new views', () => {
    expect(isViewActive({ person_ids: [4, 5] }, { personIds: [5, 4], search: '', onlyWithNotes: false })).toBe(true);
  });
  it('does not match different filters', () => {
    expect(isViewActive(view, { personIds: [4], search: '', onlyWithNotes: false })).toBe(false);
    expect(isViewActive(view, { personIds: [], search: '', onlyWithNotes: true })).toBe(false);
    expect(isViewActive({ person_ids: [4, 5] }, { personIds: [4], search: '', onlyWithNotes: false })).toBe(false);
    expect(isViewActive({}, { personIds: [], search: '', onlyWithNotes: false })).toBe(true);
  });
});

describe('parseLegacyPresets', () => {
  it('reads old presets into drafts of the given scope', () => {
    const raw = JSON.stringify([
      { id: '1', name: ' Customer meetings ', filters: { meeting_type: 'customer' } },
      { id: '2', name: 'Empty', filters: {} },
    ]);
    expect(parseLegacyPresets(raw, 'notes')).toEqual([
      { scope: 'notes', name: 'Customer meetings', filters: { meeting_type: 'customer' } },
      { scope: 'notes', name: 'Empty', filters: {} },
    ]);
  });

  it('skips broken entries and survives broken JSON', () => {
    expect(parseLegacyPresets(null, 'notes')).toEqual([]);
    expect(parseLegacyPresets('{not json', 'notes')).toEqual([]);
    expect(parseLegacyPresets('{"a":1}', 'notes')).toEqual([]);
    const raw = JSON.stringify([null, 3, { name: '', filters: {} }, { name: 'x', filters: [] }, { name: 'ok', filters: { a: 1 } }]);
    expect(parseLegacyPresets(raw, 'activities')).toEqual([{ scope: 'activities', name: 'ok', filters: { a: 1 } }]);
  });

  it('shortens very long names to the server limit', () => {
    const [draft] = parseLegacyPresets(JSON.stringify([{ name: 'n'.repeat(120), filters: {} }]), 'notes');
    expect(draft.name).toHaveLength(80);
  });
});
