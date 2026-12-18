/**
 * One URL form for "Settings → Admin → Features" (#117).
 *   /settings?section=admin&anchor=features              scroll to the Features card
 *   /settings?section=admin&anchor=features&feature=goals  the same, with the card's search filled in
 * Admin without `anchor=features` opens at the top, as before.
 */
export interface FeaturesTarget {
  /** Scroll the Features card into view. */
  scroll: boolean;
  /** Text for the card's search box ('' = none). */
  feature: string;
}

/** The link to the Features card, optionally filtered by a feature key or any search text. */
export function featuresLink(feature?: string): string {
  const params = new URLSearchParams({ section: 'admin', anchor: 'features' });
  const f = feature?.trim();
  if (f) params.set('feature', f);
  return `/settings?${params.toString()}`;
}

/** Reads a location search string. Returns null when the URL is not a Features link. */
export function parseFeaturesTarget(search: string): FeaturesTarget | null {
  const params = new URLSearchParams(search);
  if (params.get('section') !== 'admin') return null;
  const feature = (params.get('feature') ?? '').trim();
  const scroll = params.get('anchor') === 'features';
  if (!scroll && !feature) return null;
  return { scroll: scroll || Boolean(feature), feature };
}
