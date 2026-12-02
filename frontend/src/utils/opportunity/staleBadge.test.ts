import { describe, expect, it } from 'vitest';
import { isOpportunitiesPath, opportunitiesDockTooltip, opportunitiesSubtitle, overdueRingWidth, staleOpportunitiesTooltip } from './staleBadge';

describe('staleBadge helpers', () => {
  it('tooltip names the stale count and threshold', () => {
    expect(opportunitiesDockTooltip(3, 14)).toBe('Opportunities · 3 not checked for 14+ days');
    expect(opportunitiesDockTooltip(0, 14)).toBe('Opportunities');
  });
  it('subtitle joins open count, total and stale', () => {
    expect(opportunitiesSubtitle(12, '€1.2M', 3, 14)).toBe('12 open · €1.2M · 3 not checked for 14+ days');
    expect(opportunitiesSubtitle(0, '–', 0, 14)).toBe('0 open · all checked recently');
  });
  it('matches opportunity routes only', () => {
    expect(isOpportunitiesPath('/opportunities')).toBe(true);
    expect(isOpportunitiesPath('/opportunities/5')).toBe(true);
    expect(isOpportunitiesPath('/opportunity')).toBe(false);
  });
  it('account tooltip and ring width', () => {
    expect(staleOpportunitiesTooltip(1, 14)).toBe('1 opportunity not checked for 14+ days');
    expect(staleOpportunitiesTooltip(3, 14)).toBe('3 opportunities not checked for 14+ days');
    expect([0, 1, 2, 5, 9].map(overdueRingWidth)).toEqual([0, 2, 3, 6, 6]);
  });
});
