import type { SettingsSection } from './useSettingsPage';

/** Sections other screens may link to with /settings?section=... (for example the AI status chip). */
export const DEEP_LINK_SECTIONS: readonly SettingsSection[] = [
  'statistics', 'products', 'archive', 'appearance', 'clusters', 'accounts', 'roles', 'persons', 'customers',
  'activities', 'opportunities', 'product-highlights', 'images',
  'email-capture', 'calendar', 'voice-notes', 'my-sources',
  'ai', 'linkedin', 'webhooks', 'connections', 'mcp', 'import-export', 'backup', 'security', 'admin', 'sponsorship', 'about', 'debug', 'databases',
];

/** The page a `?section=` link opens. `databases` is the shared URL id of both Databases pages: it opens SQLite. */
export function sectionFromSearch(search: string): SettingsSection {
  const requested = new URLSearchParams(search).get('section');
  const found = DEEP_LINK_SECTIONS.find(section => section === requested);
  if (found === 'databases') return 'databases-sqlite';
  // Settings opens on the overview.
  return found ?? 'overview';
}
