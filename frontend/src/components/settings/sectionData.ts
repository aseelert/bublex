import type { SettingsSection } from './useSettingsPage';

/** Lists a settings section needs loaded when it opens (the page does not load them up front). */
export const SECTION_LISTS: Partial<Record<SettingsSection, { accounts?: boolean; persons?: boolean }>> = {
  calendar: { accounts: true, persons: true },
  'email-capture': { accounts: true },
  'import-export': { accounts: true },
};

/**
 * Left-hand navigation of the Settings page, grouped the way people think about it. "Your accounts"
 * is in the order you set a new workspace up: a group of accounts first, then the accounts, then
 * the roles, then the people (who get a role and are assigned to accounts), then the customers.
 */
export const SETTINGS_NAV_GROUPS: ReadonlyArray<{ label: string; ids: readonly SettingsSection[] }> = [
  { label: 'Workspace', ids: ['appearance', 'statistics', 'products'] },
  { label: 'Your accounts', ids: ['clusters', 'accounts', 'roles', 'persons', 'customers'] },
  { label: 'Sales', ids: ['opportunities', 'product-highlights'] },
  { label: 'Work', ids: ['activities', 'calendar'] },
  { label: 'Capture', ids: ['email-capture', 'voice-notes', 'images', 'my-sources'] },
  { label: 'AI', ids: ['ai', 'linkedin', 'mcp'] },
  { label: 'System', ids: ['backup', 'security', 'import-export', 'archive', 'webhooks', 'admin', 'sponsorship', 'about'] },
  { label: 'Developer', ids: ['debug', 'databases'] },
];
