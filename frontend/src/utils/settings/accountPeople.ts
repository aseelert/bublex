/**
 * People on an account: pure logic of the picker in Settings → Accounts
 * ======================================================================
 *
 * The edit and the new-account form pick the people of an account with `AccountPeoplePicker`
 * (`components/settings/AccountPeoplePicker.tsx`): the chosen people on top as chips, below a search
 * and the list of everybody grouped by role. Search, toggling and "select all shown" come from the
 * shared person picker (`utils/personPicker.ts`); this module adds what the inline picker needs on top:
 * the role groups with their colour and counts, "add / remove all of a role", the order of the chips
 * and the flat order the arrow keys walk through. No React, no network.
 */
import { compareNames } from './longLists';
import { NO_ROLE, deselectShown, filterPeople, roleKey, selectAllShown, type PickerPerson } from '../personPicker';

/** A person as the account picker lists it: the shared picker person plus the role colour. */
export interface AccountPickerPerson extends PickerPerson {
  /** Colour of the role (hex), when the role has one. */
  color?: string;
}

/** The fields of a `Person` the picker reads (role object or the old free-text role). */
export interface AccountPickerSource {
  id: number;
  name: string;
  role?: { name?: string | null; color?: string | null } | null;
  role_type?: string | null;
}

/** Turn people from the API into picker rows (role label with `_` as spaces, the role colour). */
export function toAccountPickerPeople(persons: readonly AccountPickerSource[]): AccountPickerPerson[] {
  return persons.map((person) => ({
    id: person.id,
    name: person.name,
    role: (person.role?.name ?? person.role_type ?? '').replace(/_/g, ' ').trim(),
    color: person.role?.color || undefined,
  }));
}

/** One role in the list: its people (A–Z), how many of them are chosen, and the role colour. */
export interface RoleGroup {
  role: string;
  color?: string;
  people: AccountPickerPerson[];
  selectedCount: number;
}

/**
 * The list under the search: people matching `query` (name or role, every word must match, accents and
 * case ignored), grouped by role. Roles A–Z with "No role" last; inside a role the people A–Z. Chosen
 * people stay in the list (shown checked), so the list does not jump while the user clicks.
 */
export function groupPeopleByRole(
  people: readonly AccountPickerPerson[],
  selected: readonly number[],
  query = '',
): RoleGroup[] {
  const have = new Set(selected);
  const groups = new Map<string, RoleGroup>();
  for (const person of filterPeople(people, query) as AccountPickerPerson[]) {
    const key = roleKey(person);
    let group = groups.get(key);
    if (!group) {
      group = { role: key, color: undefined, people: [], selectedCount: 0 };
      groups.set(key, group);
    }
    if (!group.color && person.color) group.color = person.color;
    group.people.push(person);
    if (have.has(person.id)) group.selectedCount += 1;
  }
  const list = [...groups.values()];
  for (const group of list) group.people.sort((a, b) => compareNames(a.name, b.name));
  return list.sort((a, b) => {
    if (a.role === NO_ROLE) return 1;
    if (b.role === NO_ROLE) return -1;
    return compareNames(a.role, b.role);
  });
}

/** True when every person of the group is chosen (the role button then offers "Remove all"). */
export const roleFullySelected = (group: RoleGroup): boolean => group.people.length > 0 && group.selectedCount === group.people.length;

/**
 * The role button: adds every listed person of the role, or, when all of them are chosen already,
 * removes them. Only the people shown in the group count, so a search narrows what is added.
 */
export function toggleRole(selected: readonly number[], group: RoleGroup): number[] {
  return roleFullySelected(group) ? deselectShown(selected, group.people) : selectAllShown(selected, group.people);
}

/**
 * The chips on top: the chosen people that still exist, A–Z by name. Ids of people that are gone or
 * archived are left out (the server keeps archived people on the account by itself).
 */
export function selectedPeople(selected: readonly number[], people: readonly AccountPickerPerson[]): AccountPickerPerson[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  const seen = new Set<number>();
  const chosen: AccountPickerPerson[] = [];
  for (const id of selected) {
    const person = byId.get(id);
    if (person && !seen.has(id)) {
      seen.add(id);
      chosen.push(person);
    }
  }
  return chosen.sort((a, b) => compareNames(a.name, b.name));
}

/** The ids in the order the list shows them, for the arrow keys (role by role, A–Z inside). */
export const flatOrder = (groups: readonly RoleGroup[]): number[] => groups.flatMap((group) => group.people.map((person) => person.id));

/** "3 assigned", "No one assigned yet". */
export const assignedText = (count: number): string => (count === 0 ? 'No one assigned yet' : `${count} assigned`);
