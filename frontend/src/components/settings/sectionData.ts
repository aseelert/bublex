import type { SettingsSection } from './useSettingsPage';

/** Lists a settings section needs loaded when it opens (the page does not load them up front). */
export const SECTION_LISTS: Partial<Record<SettingsSection, { accounts?: boolean; persons?: boolean }>> = {
  calendar: { accounts: true, persons: true },
  'email-capture': { accounts: true },
  'import-export': { accounts: true },
  connections: { accounts: true },
};

/**
 * Left-hand navigation of the Settings page, grouped the way people think about it. "Your accounts"
 * is in the order you set a new workspace up: a group of accounts first, then the accounts, then
 * the roles, then the people (who get a role and are assigned to accounts), then the customers.
 * Keep each group at five rows or fewer (Data has four sections plus the Clean-up link), so the overview cards
 * stay short and even.
 */
/** Group that ends with the link to the Clean-up page (it is a page of its own, not a settings section). */
export const CLEANUP_GROUP = 'Data';

export const SETTINGS_NAV_GROUPS: ReadonlyArray<{ label: string; ids: readonly SettingsSection[] }> = [
  { label: 'Workspace', ids: ['appearance', 'statistics', 'products'] },
  { label: 'Your accounts', ids: ['clusters', 'accounts', 'roles', 'persons', 'customers'] },
  { label: 'Sales', ids: ['opportunities', 'product-highlights'] },
  { label: 'Work', ids: ['activities', 'calendar'] },
  { label: 'Capture', ids: ['email-capture', 'voice-notes', 'images', 'my-sources'] },
  { label: 'AI & connections', ids: ['ai', 'linkedin', 'mcp', 'webhooks', 'connections'] },
  { label: 'Data', ids: ['backup', 'import-export', 'archive'] },
  { label: 'Admin', ids: ['security', 'admin', 'sponsorship', 'about'] },
  { label: 'Developer', ids: ['debug', 'databases'] },
];
