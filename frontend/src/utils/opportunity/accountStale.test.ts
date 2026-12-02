// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { staleOpportunityCount } from './accountStale';

const now = new Date(2026, 10, 30);
const opp = (extra: object) => ({ title: 't', link: 'https://x.force.com/a', ...extra });

describe('staleOpportunityCount', () => {
  it('counts open, tracked opportunities not checked within the threshold', () => {
    const account = {
      salesforce_opportunities: [
        opp({ stage: 'design', last_checked: '2026-11-01' }), // 29 days: stale
        opp({ stage: 'design', last_checked: '2026-11-25' }), // fresh
        opp({ stage: 'qualify' }), // never checked: stale
        opp({ stage: 'closed', last_checked: '2026-01-01' }), // closed: never stale
        opp({}), // no stage: not tracked
        opp({ stage: 'design', archived: true }), // archived
      ],
    };
    expect(staleOpportunityCount(account, 14, now)).toBe(2);
    expect(staleOpportunityCount(account, 40, now)).toBe(1);
  });
  it('handles missing data', () => {
    expect(staleOpportunityCount(null)).toBe(0);
    expect(staleOpportunityCount({})).toBe(0);
  });
});
