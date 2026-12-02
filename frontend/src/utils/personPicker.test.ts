// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  NO_ROLE,
  allShownSelected,
  deselectShown,
  filterPeople,
  moveActive,
  personIdsParam,
  peopleCount,
  pruneSelection,
  readStoredPersonIds,
  roleOptions,
  selectAllShown,
  selectionChips,
  splitAvatars,
  selectionText,
  togglePerson,
  type PickerPerson,
} from './personPicker';

const people: PickerPerson[] = [
  { id: 1, name: 'Sam Miller', role: 'Sales' },
  { id: 2, name: 'Alex Seelert', role: 'Tech Sales' },
  { id: 3, name: 'Zoë Weiß', role: 'Sales' },
  { id: 4, name: 'Kim Nobody', role: '' },
  { id: -1, name: 'Unassigned', role: 'Activities nobody owns yet', virtual: true },
];

describe('togglePerson', () => {
  it('adds a missing id and removes a present one without touching the input', () => {
    const start = [1, 2];
    expect(togglePerson(start, 3)).toEqual([1, 2, 3]);
    expect(togglePerson(start, 1)).toEqual([2]);
    expect(start).toEqual([1, 2]);
  });
});

describe('selectAllShown / deselectShown / allShownSelected', () => {
  const shown = people.filter((p) => p.role === 'Sales');
  it('adds only what is shown and keeps earlier picks', () => {
    expect(selectAllShown([2], shown)).toEqual([2, 1, 3]);
    expect(selectAllShown([1, 2], shown)).toEqual([1, 2, 3]);
    expect(selectAllShown([], [])).toEqual([]);
  });
  it('removes only what is shown', () => {
    expect(deselectShown([1, 2, 3], shown)).toEqual([2]);
  });
  it('knows when everything shown is selected', () => {
    expect(allShownSelected([1, 3, 9], shown)).toBe(true);
    expect(allShownSelected([1], shown)).toBe(false);
    expect(allShownSelected([1], [])).toBe(false);
  });
});

describe('roleOptions', () => {
  it('counts people per role, alphabetical, with "No role" last and stand-ins ignored', () => {
    expect(roleOptions(people)).toEqual([
      { role: 'Sales', count: 2 },
      { role: 'Tech Sales', count: 1 },
      { role: NO_ROLE, count: 1 },
    ]);
  });
});

describe('filterPeople', () => {
  it('lists the stand-in first, then people by name', () => {
    expect(filterPeople(people, '').map((p) => p.id)).toEqual([-1, 2, 4, 1, 3]);
  });

  it('searches name and role, every word must match, ignoring case and accents', () => {
    expect(filterPeople(people, 'alex').map((p) => p.id)).toEqual([2]);
    expect(filterPeople(people, 'tech sales').map((p) => p.id)).toEqual([2]);
    expect(filterPeople(people, 'zoe weiss').map((p) => p.id)).toEqual([]); // ß is not ss, but accents fold
    expect(filterPeople(people, 'zoe').map((p) => p.id)).toEqual([3]);
    expect(filterPeople(people, 'sales miller').map((p) => p.id)).toEqual([1]);
    expect(filterPeople(people, 'nothing like this')).toEqual([]);
  });

  it('narrows by role, including people without one, and hides stand-ins then', () => {
    expect(filterPeople(people, '', 'Sales').map((p) => p.id)).toEqual([1, 3]);
    expect(filterPeople(people, '', NO_ROLE).map((p) => p.id)).toEqual([4]);
    expect(filterPeople(people, 'mil', 'Sales').map((p) => p.id)).toEqual([1]);
  });

  it('can be limited to the people of an account', () => {
    expect(filterPeople(people, '', null, new Set([1, 4])).map((p) => p.id)).toEqual([4, 1]);
  });

  it('finds the stand-in by its name', () => {
    expect(filterPeople(people, 'unass').map((p) => p.id)).toEqual([-1]);
  });
});

describe('selectionChips / selectionText', () => {
  it('shows nothing for no selection or unknown ids', () => {
    expect(selectionChips([], people)).toEqual({ kind: 'none' });
    expect(selectionChips([99], people)).toEqual({ kind: 'none' });
    expect(selectionText([], people)).toBe('');
  });

  it('shows one chip per person up to two', () => {
    expect(selectionChips([2], people)).toEqual({ kind: 'people', items: [{ id: 2, label: 'Alex Seelert' }] });
    expect(selectionChips([2, 1], people)).toMatchObject({ kind: 'people' });
    expect(selectionText([2, 1], people)).toBe('Alex Seelert, Sam Miller');
    // the header chip asks for one name at most: two people read "2 people" next to the avatar stack
    expect(selectionText([2, 1], people, 1)).toBe('2 people');
  });

  it('switches to a count when there are many', () => {
    expect(selectionChips([1, 2, 3], people)).toEqual({ kind: 'summary', text: '3 people', ids: [1, 2, 3] });
    expect(selectionText([1, 2, 3], people)).toBe('3 people');
    // unknown ids are not counted
    expect(selectionChips([1, 2, 3, 99], people)).toMatchObject({ kind: 'summary', text: '3 people' });
  });

  it('writes counts in plain words', () => {
    expect(peopleCount(1)).toBe('1 person');
    expect(peopleCount(3)).toBe('3 people');
  });
});

describe('pruneSelection', () => {
  it('drops people that no longer exist', () => {
    expect(pruneSelection([1, 5, 2], new Set([1, 2, 3]))).toEqual([1, 2]);
  });
});

describe('moveActive', () => {
  it('stays inside the list', () => {
    expect(moveActive(-1, 1, 3)).toBe(0);
    expect(moveActive(-1, -1, 3)).toBe(2);
    expect(moveActive(0, 1, 3)).toBe(1);
    expect(moveActive(2, 1, 3)).toBe(2);
    expect(moveActive(0, -1, 3)).toBe(0);
    expect(moveActive(0, 1, 0)).toBe(-1);
  });
});

describe('stored person ids', () => {
  it('reads a person_ids list', () => {
    expect(readStoredPersonIds({ person_ids: [3, 4] })).toEqual([3, 4]);
  });
  it('still reads the old single person_id', () => {
    expect(readStoredPersonIds({ person_id: 7 })).toEqual([7]);
    expect(readStoredPersonIds({ personId: 7 })).toEqual([7]);
    expect(readStoredPersonIds({ assigned_person_id: 8 })).toEqual([8]); // notes and activities views
  });
  it('merges both without duplicates and ignores junk', () => {
    expect(readStoredPersonIds({ person_ids: [3, 'x', 3.5, null, 4], person_id: 3 })).toEqual([3, 4]);
    expect(readStoredPersonIds({ person_ids: 'nope', person_id: '7' })).toEqual([]);
    expect(readStoredPersonIds({})).toEqual([]);
  });
  it('builds the query value', () => {
    expect(personIdsParam([3, 4])).toBe('3,4');
    expect(personIdsParam([])).toBe('');
  });
});

describe('splitAvatars', () => {
  it('shows all when they fit, no overflow', () => {
    expect(splitAvatars(['A'])).toEqual({ shown: ['A'], extra: 0, hidden: [] });
    expect(splitAvatars(['A', 'B'])).toEqual({ shown: ['A', 'B'], extra: 0, hidden: [] });
  });

  it('shows two avatars and a +N for the rest', () => {
    expect(splitAvatars(['A', 'B', 'C', 'D'])).toEqual({ shown: ['A', 'B'], extra: 2, hidden: ['C', 'D'] });
  });

  it('honours a custom max', () => {
    expect(splitAvatars(['A', 'B', 'C'], 1)).toMatchObject({ shown: ['A'], extra: 2 });
  });
});
