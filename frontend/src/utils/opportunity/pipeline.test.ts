import { describe, expect, it } from 'vitest';
import { formatTotals, isStale, newOpportunityDefaults, statusLabel, summarize } from './pipeline';

const NOW = new Date(2026, 9, 7);

describe('opportunity pipeline helpers', () => {
  it('labels closed outcomes and open stages', () => {
    expect(statusLabel({ stage: 'qualify' })).toBe('Qualify');
    expect(statusLabel({ stage: 'closed', outcome: 'won' })).toBe('Closed · Won');
    expect(statusLabel({ stage: 'closed' })).toBe('Closed');
    expect(statusLabel({})).toBe('');
  });

  it('treats open entries as stale when never checked or older than the threshold', () => {
    expect(isStale({ stage: 'engage' }, 14, NOW)).toBe(true);
    expect(isStale({ stage: 'engage', last_checked: '2026-10-01' }, 14, NOW)).toBe(false);
    expect(isStale({ stage: 'engage', last_checked: '2026-09-01' }, 14, NOW)).toBe(true);
    expect(isStale({ stage: 'closed' }, 14, NOW)).toBe(false);
    expect(isStale({}, 14, NOW)).toBe(false); // plain links are never stale
  });

  it('summarizes per stage, open total, outcomes and ignores archived/untracked entries', () => {
    const s = summarize(
      [
        { stage: 'engage', amount: 100, currency: 'EUR', last_checked: '2026-10-06' },
        { stage: 'propose', amount: 300 },
        { stage: 'negotiate', amount: 50, currency: 'USD' },
        { stage: 'closed', outcome: 'won', amount: 1000 },
        { stage: 'closed', outcome: 'lost', amount: 700 },
        {},
        { stage: 'engage', amount: 9999, archived: true },
      ],
      14,
      NOW,
    );
    expect(s.tracked).toBe(5);
    expect(s.open).toEqual({ count: 3, amount: { EUR: 400, USD: 50 } });
    expect(s.won.amount).toEqual({ EUR: 1000 });
    expect(s.lost.count).toBe(1);
    expect(s.stale).toBe(2);
    expect(s.byStage.engage.count).toBe(1);
  });

  it('formats mixed currency totals', () => {
    expect(formatTotals({})).toBe('—');
    expect(formatTotals({ EUR: 1, USD: 2 })).toContain('+');
  });

  it('pre-fills engage, 5000 EUR for new Salesforce opportunities only', () => {
    expect(newOpportunityDefaults(true)).toEqual({ stage: 'engage', amount: 5000, currency: 'EUR' });
    expect(newOpportunityDefaults(false)).toEqual({});
  });
});
