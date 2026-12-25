// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CLEANUP_GROUP, SETTINGS_NAV_GROUPS, SECTION_LISTS } from './sectionData';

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
    expect(ids).toHaveLength(30); // + products, archive, webhooks, connections, about, sponsorship, security
  });
  it('sets a workspace up in order: groups, accounts, roles, people, customers', () => {
    const structure = SETTINGS_NAV_GROUPS.find((group) => group.label === 'Your accounts')?.ids;
    expect(structure).toEqual(['clusters', 'accounts', 'roles', 'persons', 'customers']);
  });
  it('keeps every overview card at five rows or fewer, Clean-up link included', () => {
    for (const group of SETTINGS_NAV_GROUPS) {
      const rows = group.ids.length + (group.label === CLEANUP_GROUP ? 1 : 0);
      expect(rows, group.label).toBeLessThanOrEqual(5);
    }
  });
  it('puts the Clean-up link into an existing group', () => {
    expect(SETTINGS_NAV_GROUPS.map((group) => group.label)).toContain(CLEANUP_GROUP);
  });
  it('splits the old System group into Data and Admin, and Webhooks joins AI', () => {
    const of = (label: string) => SETTINGS_NAV_GROUPS.find((group) => group.label === label)?.ids;
    expect(of('Data')).toEqual(['backup', 'import-export', 'archive']);
    expect(of('Admin')).toEqual(['security', 'admin', 'sponsorship', 'about']);
    expect(of('AI & connections')).toEqual(['ai', 'linkedin', 'mcp', 'webhooks', 'connections']);
    expect(of('System')).toBeUndefined();
  });
});
