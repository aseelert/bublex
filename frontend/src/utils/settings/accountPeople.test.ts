// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  assignedText,
  flatOrder,
  groupPeopleByRole,
  roleFullySelected,
  selectedPeople,
  toAccountPickerPeople,
  toggleRole,
} from './accountPeople';

const people = toAccountPickerPeople([
  { id: 1, name: 'Priya Nair', role: { name: 'Technical Specialist', color: '#2E9E6A' } },
  { id: 2, name: 'Alex Morgan', role: { name: 'Account Executive', color: '#4F46E5' } },
  { id: 3, name: 'Jordan Lee', role: { name: 'Technical Specialist', color: '#2E9E6A' } },
  { id: 4, name: 'Sam Rivera', role: null },
  { id: 5, name: 'Chris Böhm', role_type: 'client_engineer' },
  { id: 6, name: 'adam Fox', role: { name: 'Account Executive', color: '#4F46E5' } },
]);

describe('toAccountPickerPeople', () => {
  it('takes the role name and colour, falls back to the old free-text role', () => {
    expect(people[0]).toEqual({ id: 1, name: 'Priya Nair', role: 'Technical Specialist', color: '#2E9E6A' });
    expect(people[3]).toEqual({ id: 4, name: 'Sam Rivera', role: '', color: undefined });
    expect(people[4].role).toBe('client engineer');
  });
});

describe('groupPeopleByRole', () => {
  it('groups by role A–Z with "No role" last, people A–Z inside', () => {
    const groups = groupPeopleByRole(people, []);
    expect(groups.map((g) => g.role)).toEqual(['Account Executive', 'client engineer', 'Technical Specialist', 'No role']);
    expect(groups[0].people.map((p) => p.name)).toEqual(['adam Fox', 'Alex Morgan']);
    expect(groups[2].people.map((p) => p.name)).toEqual(['Jordan Lee', 'Priya Nair']);
    expect(groups[0].color).toBe('#4F46E5');
    expect(groups[3].color).toBeUndefined();
  });

  it('counts the chosen people per role and keeps them in the list', () => {
    const groups = groupPeopleByRole(people, [1, 3, 2]);
    const tech = groups.find((g) => g.role === 'Technical Specialist')!;
    expect(tech.selectedCount).toBe(2);
    expect(tech.people).toHaveLength(2);
    expect(groups.find((g) => g.role === 'Account Executive')!.selectedCount).toBe(1);
  });

  it('filters by name or role, ignoring case and accents', () => {
    expect(flatOrder(groupPeopleByRole(people, [], 'bohm'))).toEqual([5]);
    expect(flatOrder(groupPeopleByRole(people, [], 'technical'))).toEqual([3, 1]);
    expect(flatOrder(groupPeopleByRole(people, [], 'alex exec'))).toEqual([2]);
    expect(groupPeopleByRole(people, [], 'nobody here')).toEqual([]);
  });
});

describe('toggleRole', () => {
  it('adds every person of the role, then removes them when all are chosen', () => {
    const [ae] = groupPeopleByRole(people, [4]);
    const added = toggleRole([4], ae);
    expect(added).toEqual([4, 6, 2]);
    const [aeAll] = groupPeopleByRole(people, added);
    expect(roleFullySelected(aeAll)).toBe(true);
    expect(toggleRole(added, aeAll)).toEqual([4]);
  });

  it('adds only the people the search shows', () => {
    const [tech] = groupPeopleByRole(people, [], 'priya');
    expect(toggleRole([], tech)).toEqual([1]);
  });

  it('a partly chosen role is filled up, not emptied', () => {
    const tech = groupPeopleByRole(people, [3]).find((g) => g.role === 'Technical Specialist')!;
    expect(roleFullySelected(tech)).toBe(false);
    expect(toggleRole([3], tech)).toEqual([3, 1]);
  });
});

describe('selectedPeople', () => {
  it('lists the chosen people A–Z, skips unknown ids and duplicates', () => {
    expect(selectedPeople([1, 99, 2, 1], people).map((p) => p.id)).toEqual([2, 1]);
    expect(selectedPeople([], people)).toEqual([]);
  });
});

describe('flatOrder and assignedText', () => {
  it('walks role by role in list order', () => {
    expect(flatOrder(groupPeopleByRole(people, []))).toEqual([6, 2, 5, 3, 1, 4]);
  });

  it('says how many are assigned', () => {
    expect(assignedText(0)).toBe('No one assigned yet');
    expect(assignedText(3)).toBe('3 assigned');
  });
});
