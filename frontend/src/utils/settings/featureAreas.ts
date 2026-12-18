/**
 * The tabs of Settings → Admin → Features: one per area, in this order.
 * ====================================================================
 * Each feature names its area in the backend (`area` in `backend/app/features.py`, sent by
 * GET /api/admin/features). The labels live here; a backend test checks that every area of the
 * backend has an entry below. A feature with an unknown area (an older backend) goes to the tab
 * "Other", which is only shown when it holds something.
 */
import type { FeatureFlag } from '../../services/api/admin.api';

export interface FeatureArea {
  id: string;
  label: string;
}

export const FEATURE_AREAS: readonly FeatureArea[] = [
  { id: 'ai', label: 'AI' },
  { id: 'notes', label: 'Notes & work' },
  { id: 'goals', label: 'Goals' },
  { id: 'capture', label: 'Capture' },
  { id: 'sources', label: 'Sources' },
  { id: 'connections', label: 'Connections' },
  { id: 'system', label: 'Data & system' },
];

export const OTHER_AREA: FeatureArea = { id: 'other', label: 'Other' };

/** Every tab id, "Other" last. */
export const FEATURE_AREA_IDS: readonly string[] = [...FEATURE_AREAS.map((a) => a.id), OTHER_AREA.id];

const KNOWN = new Set(FEATURE_AREAS.map((a) => a.id));

/** The tab of a feature. */
export function areaOf(feature: Pick<FeatureFlag, 'area'>): string {
  return feature.area && KNOWN.has(feature.area) ? feature.area : OTHER_AREA.id;
}

export function areaLabel(id: string): string {
  return FEATURE_AREAS.find((a) => a.id === id)?.label ?? OTHER_AREA.label;
}

/** The main switch of a tab, shown first (AI: every AI function hangs on it). */
export const PINNED: Record<string, string> = { ai: 'ai' };

export type FeatureShow = 'all' | 'on' | 'off' | 'changed';

/** A switch the admin changed: it is not at its default. */
export const isChanged = (f: Pick<FeatureFlag, 'enabled' | 'default' | 'overridden'>) => f.overridden || f.enabled !== f.default;

function matchesQuery(f: FeatureFlag, q: string): boolean {
  if (!q) return true;
  return (
    f.label.toLowerCase().includes(q) ||
    f.description.toLowerCase().includes(q) ||
    f.key.includes(q) ||
    (f.issue ?? '').toLowerCase().includes(q) ||
    areaLabel(areaOf(f)).toLowerCase().includes(q)
  );
}

function matchesShow(f: FeatureFlag, show: FeatureShow): boolean {
  if (show === 'on') return f.enabled;
  if (show === 'off') return !f.enabled;
  if (show === 'changed') return isChanged(f);
  return true;
}

/** The features to list: by search text (all tabs) and by All / On / Off / Changed from default. */
export function filterFeatures(features: FeatureFlag[], query: string, show: FeatureShow): FeatureFlag[] {
  const q = query.trim().toLowerCase();
  return features.filter((f) => matchesShow(f, show) && matchesQuery(f, q));
}

/** The features of one tab, its main switch first, otherwise in the registry's order. */
export function featuresOfArea(features: FeatureFlag[], area: string): FeatureFlag[] {
  const own = features.filter((f) => areaOf(f) === area);
  const pinned = PINNED[area];
  if (!pinned) return own;
  return [...own.filter((f) => f.key === pinned), ...own.filter((f) => f.key !== pinned)];
}

/** Results of a search over all tabs, in tab order (main switches first). */
export function featuresInTabOrder(features: FeatureFlag[]): FeatureFlag[] {
  return FEATURE_AREA_IDS.flatMap((id) => featuresOfArea(features, id));
}

export interface AreaCount {
  id: string;
  label: string;
  on: number;
  total: number;
  changed: number;
}

/** "on of total" per tab; "Other" only when it holds something. */
export function areaCounts(features: FeatureFlag[]): AreaCount[] {
  const out: AreaCount[] = [];
  for (const a of [...FEATURE_AREAS, OTHER_AREA]) {
    const own = features.filter((f) => areaOf(f) === a.id);
    if (a.id === OTHER_AREA.id && own.length === 0) continue;
    out.push({ id: a.id, label: a.label, on: own.filter((f) => f.enabled).length, total: own.length, changed: own.filter(isChanged).length });
  }
  return out;
}

/** The tab that holds a feature key ('' when the text is not a key, for example a search word). */
export function areaOfKey(features: FeatureFlag[], key: string): string {
  const f = features.find((x) => x.key === key.trim());
  return f ? areaOf(f) : '';
}
