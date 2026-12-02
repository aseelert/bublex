/** Account health (backend: app/services/account_health.py): level, colour class, filter and tooltip helpers. */
export type HealthLevel = 'good' | 'watch' | 'risk' | 'no_data' | 'snoozed';
export type OverrideLevel = 'good' | 'watch' | 'risk';
/** Manual settings of an account (accounts.health_*), ISO dates, null = automatic. */
export interface ManualHealth { cadence_days: number | null; snooze_until: string | null; override_level: OverrideLevel | null; override_until: string | null; note: string | null }
export interface AccountHealth { score: number | null; level: HealthLevel; reasons: string[]; auto_level?: HealthLevel; manual?: ManualHealth }
export type HealthFilter = 'all' | 'risk' | 'watch' | 'good' | 'snoozed';
/** Body of PUT /accounts/{id}/health-settings: only sent keys change, null clears. */
export type HealthSettingsPatch = Partial<{ cadence_days: number | null; snooze_until: string | null; override_level: OverrideLevel | null; override_until: string | null; note: string | null }>;

export const HEALTH_FILTERS: { id: HealthFilter; label: string }[] = [
  { id: 'all', label: 'All' }, { id: 'risk', label: 'At risk' }, { id: 'watch', label: 'Watch' }, { id: 'good', label: 'Good' }, { id: 'snoozed', label: 'Snoozed' },
];

/** The "Snoozed" chip only shows when at least one account is snoozed (or it is the active filter). */
export const visibleHealthFilters = (counts: Record<HealthFilter, number>, active: HealthFilter) =>
  HEALTH_FILTERS.filter((f) => f.id !== 'snoozed' || counts.snoozed > 0 || active === 'snoozed');

export const HEALTH_LABEL: Record<HealthLevel, string> = { good: 'Good', watch: 'Watch', risk: 'At risk', no_data: 'No data', snoozed: 'Snoozed' };

export const CADENCE_PRESETS = [30, 60, 90, 180];
export const SNOOZE_PRESETS: { days: number; label: string }[] = [{ days: 14, label: '2 weeks' }, { days: 30, label: '1 month' }, { days: 90, label: '3 months' }];

/** Local calendar day plus ``days`` as YYYY-MM-DD (no UTC shift). */
export function isoInDays(days: number, from: Date = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** YYYY-MM-DD as DD.MM.YYYY. */
export const formatDe = (iso?: string | null): string => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');

/** Small marker on a bubble or dot: moon for snoozed, pin for a manual level, none otherwise. */
export function healthBadge(h?: AccountHealth | null): 'snoozed' | 'pinned' | null {
  if (!h) return null;
  if (h.level === 'snoozed') return 'snoozed';
  const m = h.manual;
  return m?.override_level && h.level === m.override_level ? 'pinned' : null;
}

/** True when any manual setting is stored (cadence, snooze or level), so "Back to automatic" is useful. */
export const hasManualSettings = (h?: AccountHealth | null): boolean => {
  const m = h?.manual;
  return !!m && (m.cadence_days !== null || m.snooze_until !== null || m.override_level !== null);
};

export const RESET_HEALTH: HealthSettingsPatch = { cadence_days: null, snooze_until: null, override_level: null, override_until: null, note: null };

/** Patch for "Set level ... until [date] + note"; an empty date means until removed. */
export const levelPatch = (level: OverrideLevel, until: string, note: string): HealthSettingsPatch => ({
  override_level: level, override_until: until || null, note: note.trim() || null,
});

/** CSS class that carries the pastel colour of a level (styles/bubble/opportunities.css). */
export const healthClass = (h?: AccountHealth | null): string => `h-${h?.level ?? 'no_data'}`;

export const matchesHealthFilter = (h: AccountHealth | undefined, filter: HealthFilter): boolean =>
  filter === 'all' || h?.level === filter;

/** "At risk 34/100: No note for 41 days; 2 overdue activities" */
export function healthTooltip(h?: AccountHealth | null): string {
  if (!h) return '';
  const head = h.score === null ? HEALTH_LABEL[h.level] : `${HEALTH_LABEL[h.level]} ${h.score}/100`;
  return h.reasons.length ? `${head}: ${h.reasons.join('; ')}` : head;
}

export const healthCounts = (map: Record<string, AccountHealth>, ids: number[]): Record<HealthFilter, number> => {
  const out: Record<HealthFilter, number> = { all: ids.length, risk: 0, watch: 0, good: 0, snoozed: 0 };
  ids.forEach((id) => { const l = map[String(id)]?.level; if (l === 'risk' || l === 'watch' || l === 'good' || l === 'snoozed') out[l] += 1; });
  return out;
};
