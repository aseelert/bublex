import { describe, expect, it } from 'vitest';
import { RESET_HEALTH, formatDe, hasManualSettings, healthBadge, healthClass, healthCounts, healthTooltip, isoInDays, levelPatch, matchesHealthFilter, visibleHealthFilters, type AccountHealth, type ManualHealth } from './accountHealth';

const risk: AccountHealth = { score: 34, level: 'risk', reasons: ['No note for 41 days', '2 overdue activities'] };
const none: AccountHealth = { score: null, level: 'no_data', reasons: ['No notes yet'] };

describe('accountHealth', () => {
  it('maps levels to classes, unknown to no_data', () => {
    expect(healthClass(risk)).toBe('h-risk');
    expect(healthClass(undefined)).toBe('h-no_data');
  });
  it('tooltip shows score and reasons, no score for no data', () => {
    expect(healthTooltip(risk)).toBe('At risk 34/100: No note for 41 days; 2 overdue activities');
    expect(healthTooltip(none)).toBe('No data: No notes yet');
    expect(healthTooltip(undefined)).toBe('');
  });
  it('filters and counts', () => {
    expect(matchesHealthFilter(risk, 'all')).toBe(true);
    expect(matchesHealthFilter(risk, 'good')).toBe(false);
    expect(matchesHealthFilter(undefined, 'risk')).toBe(false);
    expect(healthCounts({ '1': risk, '2': none }, [1, 2, 3])).toEqual({ all: 3, risk: 1, watch: 0, good: 0, snoozed: 0 });
  });
});

const manual = (over: Partial<ManualHealth> = {}): ManualHealth => ({ cadence_days: null, snooze_until: null, override_level: null, override_until: null, note: null, ...over });

describe('manual health settings', () => {
  it('snoozed accounts are neutral-classed, counted and badge as snoozed', () => {
    const snoozed: AccountHealth = { score: 20, level: 'snoozed', reasons: ['Snoozed until 01.03.2027'], auto_level: 'risk', manual: manual({ snooze_until: '2027-03-01' }) };
    expect(healthClass(snoozed)).toBe('h-snoozed');
    expect(healthBadge(snoozed)).toBe('snoozed');
    expect(healthTooltip(snoozed)).toBe('Snoozed 20/100: Snoozed until 01.03.2027');
    expect(healthCounts({ '1': snoozed, '2': risk }, [1, 2])).toEqual({ all: 2, risk: 1, watch: 0, good: 0, snoozed: 1 });
  });
  it('a manual level shows a pin; an automatic one does not', () => {
    const pinned: AccountHealth = { score: 20, level: 'good', reasons: [], auto_level: 'risk', manual: manual({ override_level: 'good' }) };
    expect(healthBadge(pinned)).toBe('pinned');
    expect(healthBadge(risk)).toBeNull();
    expect(healthBadge({ ...pinned, level: 'risk', manual: manual({ override_level: 'good', override_until: '2020-01-01' }) })).toBeNull(); // expired
  });
  it('the Snoozed chip only appears when needed', () => {
    const none = { all: 3, risk: 1, watch: 1, good: 1, snoozed: 0 };
    expect(visibleHealthFilters(none, 'all').map((f) => f.id)).not.toContain('snoozed');
    expect(visibleHealthFilters({ ...none, snoozed: 2 }, 'all').map((f) => f.id)).toContain('snoozed');
    expect(visibleHealthFilters(none, 'snoozed').map((f) => f.id)).toContain('snoozed');
  });
  it('dates and patches', () => {
    expect(isoInDays(14, new Date(2026, 11, 25))).toBe('2027-01-08');
    expect(formatDe('2027-01-08')).toBe('08.01.2027');
    expect(formatDe(null)).toBe('');
    expect(levelPatch('watch', '', '  quiet by design ')).toEqual({ override_level: 'watch', override_until: null, note: 'quiet by design' });
    expect(Object.values(RESET_HEALTH).every((v) => v === null)).toBe(true);
    expect(hasManualSettings({ ...risk, manual: manual({ cadence_days: 90 }) })).toBe(true);
    expect(hasManualSettings({ ...risk, manual: manual() })).toBe(false);
  });
});
