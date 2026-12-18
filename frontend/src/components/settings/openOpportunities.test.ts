// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { countOpenOpportunities } from './openOpportunities';

describe('countOpenOpportunities', () => {
  it('counts only rows without an outcome', () => {
    const rows = [{ outcome: undefined }, { outcome: null }, { outcome: 'won' }, { outcome: 'lost' }, {}];
    expect(countOpenOpportunities(rows)).toBe(3);
  });
  it('does not count won rows', () => {
    expect(countOpenOpportunities([{ outcome: 'won' }])).toBe(0);
  });
  it('does not count lost rows', () => {
    expect(countOpenOpportunities([{ outcome: 'lost' }])).toBe(0);
  });
  it('is 0 for an empty list', () => {
    expect(countOpenOpportunities([])).toBe(0);
  });
});
