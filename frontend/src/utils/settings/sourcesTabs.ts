/**
 * The tabs of Settings → My sources.
 * =================================
 *   overview    Overview: one tile per source (found, how much) and the feature switches of My sources
 *   wiki        Wiki: the markdown wiki folder, more wiki folders, plays and org chart, the folder check
 *   documents   Documents: the document folders (PDF, Word, PowerPoint, Excel, text)
 *   trackers    Loop & tasks: the PreSales Loop folder, Bob Shell tasks and monday.com boards
 *   playbooks   Playbooks: skill folders, team and role, which skills are shown as playbooks
 *   news        News: the public news feeds
 *   accounts    Accounts: which Bublex account each account name in the sources belongs to
 *   sync        Sync: Save, Preview, Sync now, the owner of new activities and the weekly schedule
 * The ids are the `?tab=` values (`/settings?section=my-sources&tab=news`) and the card → tab map of
 * "Find a setting" (`SECTION_TABS['my-sources']` in components/settings/settingsSearch.ts).
 */
export const SOURCES_TAB_IDS = ['overview', 'wiki', 'documents', 'trackers', 'playbooks', 'news', 'accounts', 'sync'] as const;
export type SourcesTab = (typeof SOURCES_TAB_IDS)[number];
export const SOURCES_DEFAULT_TAB: SourcesTab = 'overview';

/** The link to a tab of Settings → My sources (the default tab without `tab=`). */
export function sourcesSettingsLink(tab: SourcesTab = SOURCES_DEFAULT_TAB): string {
  const params = new URLSearchParams({ section: 'my-sources' });
  if (tab !== SOURCES_DEFAULT_TAB) params.set('tab', tab);
  return `/settings?${params.toString()}`;
}
