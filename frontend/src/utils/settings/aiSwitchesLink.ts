/**
 * One URL form for the card "AI on or off" at the top of Settings → AI (tab Models, the default tab).
 *   /settings?section=ai&anchor=ai-switches   open Settings → AI, scroll to the card and flash it
 * Every greyed AI control leads here while AI is switched off (see utils/ai/aiOffGuard.ts).
 * The same switches are on Settings → Admin → Features (featuresLink.ts); both read and write the feature flag API.
 */
export const AI_SWITCHES_ANCHOR = 'ai-switches';
/** The `id` of the card's heading, also its entry in "Find a setting" (settingsSearch.ts). */
export const AI_SWITCHES_CARD_ID = 'sc-ai-switches';
/** The feature flags on the card, in this order. `ai` is the main switch; the other two need it. */
export const AI_SWITCH_KEYS = ['ai', 'vector_store', 'ai_external_features'] as const;

/** The link to the card. */
export function aiSwitchesLink(): string {
  const params = new URLSearchParams({ section: 'ai', anchor: AI_SWITCHES_ANCHOR });
  return `/settings?${params.toString()}`;
}

/** True when a location search string asks for the card. */
export function isAiSwitchesTarget(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.get('section') === 'ai' && params.get('anchor') === AI_SWITCHES_ANCHOR;
}

/** The first sentence of a feature description, for the short line under a switch (the full text is its tooltip). */
export function firstSentence(text: string): string {
  const t = text.trim();
  const m = /^(.+?[.!?])\s+(?=[A-Z])/.exec(t);
  return m ? m[1] : t;
}
