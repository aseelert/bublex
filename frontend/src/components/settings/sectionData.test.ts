// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SECTION_LISTS, SETTINGS_NAV_GROUPS } from './sectionData';

describe('settings sections that need accounts and persons', () => {
  it('loads both lists for the calendar feed filters', () => {
    expect(SECTION_LISTS.calendar).toEqual({ accounts: true, persons: true });
  });
  it('loads accounts for e-mail capture', () => {
    expect(SECTION_LISTS['email-capture']?.accounts).toBe(true);
  });
});

describe('settings navigation groups', () => {
  const ids = SETTINGS_NAV_GROUPS.flatMap((group) => [...group.ids]);
  it('lists every section once', () => {
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(29); // + products, archive, webhooks, about, sponsorship, security
  });
  it('sets a workspace up in order: groups, accounts, roles, people, customers', () => {
    const structure = SETTINGS_NAV_GROUPS.find((group) => group.label === 'Your accounts')?.ids;
    expect(structure).toEqual(['clusters', 'accounts', 'roles', 'persons', 'customers']);
  });
});
