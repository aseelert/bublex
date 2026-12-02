/**
 * Pure logic of the shared person picker (issue #137): toggling, "select all shown", search and role
 * filter, the chips text, keyboard movement and the person ids that filters store (the old single
 * `person_id` and the newer `person_ids` list). No React, no network.
 */

/** What the picker needs to know about a person (`role` is the display label, '' when there is none). */
export interface PickerPerson {
  id: number;
  name: string;
  role: string;
  /** A stand-in such as "Unassigned": listed first, no avatar. */
  virtual?: boolean;
}

/** Role label used for people without a role (also the label of that role filter chip). */
export const NO_ROLE = 'No role';

/** Add the id when it is missing, remove it when it is there. Never changes the input. */
export function togglePerson(selected: readonly number[], id: number): number[] {
  return selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id];
}

/** Add every shown person (keeps the order of what was already selected, no duplicates). */
export function selectAllShown(selected: readonly number[], shown: readonly PickerPerson[]): number[] {
  const have = new Set(selected);
  const added = shown.filter((person) => !have.has(person.id)).map((person) => person.id);
  return [...selected, ...added];
}

/** Remove every shown person from the selection (the counterpart of selectAllShown). */
export function deselectShown(selected: readonly number[], shown: readonly PickerPerson[]): number[] {
  const hide = new Set(shown.map((person) => person.id));
  return selected.filter((id) => !hide.has(id));
}

/** True when there is something shown and all of it is selected. */
export function allShownSelected(selected: readonly number[], shown: readonly PickerPerson[]): boolean {
  if (shown.length === 0) return false;
  const have = new Set(selected);
  return shown.every((person) => have.has(person.id));
}

/** Role label shown on the role chips: the person's role, or "No role". */
export const roleKey = (person: Pick<PickerPerson, 'role'>): string => person.role.trim() || NO_ROLE;

/** Distinct roles with how many people carry them, alphabetical ("No role" last). Stand-ins are ignored. */
export function roleOptions(people: readonly PickerPerson[]): Array<{ role: string; count: number }> {
  const counts = new Map<string, number>();
  for (const person of people) {
    if (person.virtual) continue;
    const key = roleKey(person);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([role, count]) => ({ role, count }))
    .sort((a, b) => {
      if (a.role === NO_ROLE) return 1;
      if (b.role === NO_ROLE) return -1;
      return a.role.localeCompare(b.role);
    });
}

/**
 * People to list: stand-ins first, then everybody by name. The search matches name or role (case and
 * accent insensitive, every word must match); `role` (a role label, or null for all) narrows further.
 */
export function filterPeople(
  people: readonly PickerPerson[],
  query: string,
  role: string | null = null,
  limitTo?: ReadonlySet<number> | null,
): PickerPerson[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  return people
    .filter((person) => {
      // Stand-ins ("Unassigned") have no role and are not on any account: only the plain list and the search show them.
      if (person.virtual) return role === null && !limitTo && matchesWords(person, words);
      if (limitTo && !limitTo.has(person.id)) return false;
      if (role !== null && roleKey(person) !== role) return false;
      return matchesWords(person, words);
    })
    .sort((a, b) => {
      if (!!a.virtual !== !!b.virtual) return a.virtual ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

function matchesWords(person: PickerPerson, words: string[]): boolean {
  if (words.length === 0) return true;
  const haystack = normalize(`${person.name} ${person.role}`);
  return words.every((word) => haystack.includes(word));
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

export type SelectionChips =
  | { kind: 'none' }
  | { kind: 'people'; items: Array<{ id: number; label: string }> }
  | { kind: 'summary'; text: string; ids: number[] };

/** How many people are shown one by one before the trigger switches to "N people". */
export const MAX_CHIPS = 2;

/** Short text for a count of people: "1 person", "3 people". */
export const peopleCount = (count: number): string => `${count} ${count === 1 ? 'person' : 'people'}`;

/**
 * What the trigger shows for a selection: nothing, one chip per person (up to MAX_CHIPS) or one
 * "3 people" chip. Ids that match no known person are not shown (and not counted).
 */
export function selectionChips(
  selected: readonly number[],
  people: readonly PickerPerson[],
  maxChips: number = MAX_CHIPS,
): SelectionChips {
  const byId = new Map(people.map((person) => [person.id, person]));
  const known = selected.filter((id) => byId.has(id));
  if (known.length === 0) return { kind: 'none' };
  if (known.length <= maxChips) {
    return { kind: 'people', items: known.map((id) => ({ id, label: byId.get(id)!.name })) };
  }
  return { kind: 'summary', text: peopleCount(known.length), ids: known };
}

/** One line for places that show the selection as plain text ("Alex", "Alex, Sam", "3 people"). */
export function selectionText(selected: readonly number[], people: readonly PickerPerson[], maxNames: number = MAX_CHIPS): string {
  const chips = selectionChips(selected, people, maxNames);
  if (chips.kind === 'none') return '';
  if (chips.kind === 'summary') return chips.text;
  return chips.items.map((item) => item.label).join(', ');
}

/** Keep only ids that still exist (a person can be deleted after a filter was stored). */
export function pruneSelection(selected: readonly number[], knownIds: ReadonlySet<number>): number[] {
  return selected.filter((id) => knownIds.has(id));
}

/** Next highlighted row for the arrow keys; stays inside the list, no wrap-around surprises. */
export function moveActive(current: number, delta: number, length: number): number {
  if (length <= 0) return -1;
  if (current < 0) return delta >= 0 ? 0 : length - 1;
  return Math.min(length - 1, Math.max(0, current + delta));
}

/**
 * Read the ids of a stored filter: a `person_ids` list and/or the old single `person_id`
 * (notes and activities views used `assigned_person_id`).
 */
export function readStoredPersonIds(stored: {
  person_ids?: unknown;
  person_id?: unknown;
  assigned_person_id?: unknown;
  personIds?: unknown;
  personId?: unknown;
}): number[] {
  const ids: number[] = [];
  const add = (value: unknown) => {
    if (typeof value === 'number' && Number.isInteger(value) && !ids.includes(value)) ids.push(value);
  };
  for (const list of [stored.person_ids, stored.personIds]) {
    if (Array.isArray(list)) list.forEach(add);
  }
  add(stored.person_id);
  add(stored.assigned_person_id);
  add(stored.personId);
  return ids;
}

/** Comma separated `person_ids` query value ("" when empty; callers leave the parameter out then). */
export const personIdsParam = (ids: readonly number[]): string => ids.join(',');

/** Avatars shown in a stack before the rest collapses into a "+N" circle. */
export const MAX_AVATARS = 2;

/** Split names into the avatars shown and the "+N" overflow (count and the hidden names). */
export function splitAvatars(
  names: readonly string[],
  max: number = MAX_AVATARS,
): { shown: string[]; extra: number; hidden: string[] } {
  const limit = Math.max(0, max);
  const shown = names.slice(0, limit);
  const hidden = names.slice(limit);
  return { shown, extra: hidden.length, hidden };
}
