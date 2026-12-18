/**
 * The tabs of Settings → AI & prompts.
 * ===================================
 *   models      Models: the card "AI on or off" first, then the Ollama address, chat and embedding model,
 *               the installed models and Download models
 *   features    Per feature: which provider and model each AI feature uses
 *   providers   Providers: the external AI providers (Claude, OpenAI-compatible, Bob Shell)
 *   index       Search index: the search index model and the index health
 *   prompts     Prompts: the system and custom prompts, grouped by feature
 * The ids are the `?tab=` values (`/settings?section=ai&tab=prompts`) and the card → tab map of "Find a setting"
 * (`SECTION_TABS.ai` in components/settings/settingsSearch.ts). The link to the card "AI on or off"
 * (aiSwitchesLink.ts) opens the default tab.
 */
export const AI_TAB_IDS = ['models', 'features', 'providers', 'index', 'prompts'] as const;
export type AiTab = (typeof AI_TAB_IDS)[number];
export const AI_DEFAULT_TAB: AiTab = 'models';

/** The link to a tab of Settings → AI. */
export function aiSettingsLink(tab: AiTab = AI_DEFAULT_TAB): string {
  const params = new URLSearchParams({ section: 'ai' });
  if (tab !== AI_DEFAULT_TAB) params.set('tab', tab);
  return `/settings?${params.toString()}`;
}
