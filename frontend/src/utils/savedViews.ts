/**
 * Pure helpers for saved views (Filters menu): converting the menu's filters to and from the
 * stored shape, spotting the active view, and reading the old localStorage presets for the
 * one-time import. No React, no network.
 */
import type { SavedViewDraft, SavedViewScope } from '../services/api/saved-views.api';
import { readStoredPersonIds } from './personPicker';

/** The Filters menu state that a view captures (name masking is a privacy toggle, not a view). */
export interface MenuFilters {
  /** Several people at once; empty = everybody. */
  personIds: number[];
  search?: string;
  onlyWithNotes: boolean;
}

/** Stored shape of an `accounts` view. */
export type AccountViewFilters = {
  /** Written by the person picker. Views saved before it hold a single `person_id` instead (still read). */
  person_ids?: number[];
  search?: string;
  only_with_notes?: boolean;
};

export function toAccountViewFilters(filters: MenuFilters): AccountViewFilters {
  const stored: AccountViewFilters = {};
  if (filters.personIds && filters.personIds.length > 0) stored.person_ids = [...filters.personIds];
  const search = (filters.search ?? '').trim();
  if (search) stored.search = search;
  if (filters.onlyWithNotes) stored.only_with_notes = true;
  return stored;
}

/**
 * Filters to apply for a stored view. People that no longer exist are dropped instead of
 * showing an empty list; unknown or malformed keys are ignored.
 */
export function fromAccountViewFilters(
  stored: Record<string, unknown>,
  knownPersonIds?: ReadonlySet<number>,
): MenuFilters {
  // New views hold `person_ids`; old ones a single `person_id`.
  const personIds = readStoredPersonIds(stored).filter((id) => !knownPersonIds || knownPersonIds.has(id));
  return {
    personIds,
    search: typeof stored.search === 'string' ? stored.search : '',
    onlyWithNotes: stored.only_with_notes === true,
  };
}

const sameIds = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((id) => b.includes(id));

/** True when the current menu filters equal what the view would apply. */
export function isViewActive(stored: Record<string, unknown>, filters: MenuFilters): boolean {
  const wanted = fromAccountViewFilters(stored);
  return (
    sameIds(wanted.personIds, filters.personIds ?? []) &&
    (wanted.search ?? '').trim() === (filters.search ?? '').trim() &&
    wanted.onlyWithNotes === filters.onlyWithNotes
  );
}

/** localStorage keys of the old browser-only presets, and the scope each maps to. */
export const LEGACY_PRESET_KEYS: ReadonlyArray<{ key: string; scope: SavedViewScope }> = [
  { key: 'filter-presets-notes', scope: 'notes' },
  { key: 'filter-presets-action-items', scope: 'activities' },
];

/** Old presets were `[{id, name, filters}]`. Anything else is ignored, never thrown. */
export function parseLegacyPresets(raw: string | null, scope: SavedViewScope): SavedViewDraft[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const drafts: SavedViewDraft[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue;
    const { name, filters } = entry as { name?: unknown; filters?: unknown };
    if (typeof name !== 'string' || !name.trim()) continue;
    if (!filters || typeof filters !== 'object' || Array.isArray(filters)) continue;
    drafts.push({ scope, name: name.trim().slice(0, 80), filters: filters as Record<string, unknown> });
  }
  return drafts;
}
