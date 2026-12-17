// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { SponsorStatus } from '../services/api/sponsor.api';
import { formatDay, limitReason, sponsorPill, sponsorValidity, usagePercent } from './sponsor';

const base: SponsorStatus = {
  state: 'none', unlimited: false, plan: null, plan_label: null, licensed_to: null, expires_at: null, days_left: null,
  renews: false, ends_soon: false, grace_days: 14, problem: null, token_source: null, note_count: 12, note_limit: 150,
  free_limit: 150, base_free_limit: 150, grandfathered_notes: 0, starter_notes: 0, remaining: 138, limit_reached: false,
  sponsor_page: 'https://example.com/sponsor', token_page: null, auto_refresh: true, last_refresh: null,
};
const end = Math.floor(new Date(2027, 11, 17, 12).getTime() / 1000);

describe('sponsorship wording', () => {
  it('writes dates in German style', () => {
    expect(formatDay(end)).toBe('17.12.2027');
  });
  it('names the free plan and warns at the limit', () => {
    expect(sponsorPill(base)).toEqual({ tone: 'off', text: 'Free plan' });
    expect(sponsorPill({ ...base, note_count: 150, remaining: 0, limit_reached: true }).tone).toBe('warn');
  });
  it('shows the plan of a sponsor and reminds before a yearly token ends', () => {
    const yearly: SponsorStatus = { ...base, state: 'active', unlimited: true, plan: 'yearly', plan_label: 'Yearly sponsor', expires_at: end, days_left: 200, note_limit: null, remaining: null };
    expect(sponsorPill(yearly)).toEqual({ tone: 'on', text: 'Yearly sponsor' });
    expect(sponsorValidity(yearly)).toBe('Unlimited notes until 17.12.2027.');
    expect(sponsorPill({ ...yearly, days_left: 12, ends_soon: true })).toEqual({ tone: 'warn', text: 'Ends in 12 days' });
  });
  it('says a monthly token is renewed and a lifetime token has no end', () => {
    const monthly: SponsorStatus = { ...base, state: 'active', unlimited: true, plan: 'monthly', plan_label: 'Monthly sponsor', expires_at: end, days_left: 30, renews: true };
    expect(sponsorValidity(monthly)).toContain('renewed while the sponsorship runs');
    expect(sponsorValidity({ ...monthly, expires_at: null, renews: false })).toBe('Unlimited notes, with no end date.');
  });
  it('explains an ended token, the grace period and a broken token', () => {
    expect(sponsorValidity({ ...base, state: 'expired', expires_at: end })).toContain('ended on 17.12.2027');
    expect(sponsorValidity({ ...base, state: 'grace', expires_at: end })).toContain('up to 14 days');
    expect(sponsorValidity({ ...base, state: 'invalid', problem: 'The signature of this token is not valid.' })).toBe('The signature of this token is not valid.');
    expect(sponsorPill({ ...base, state: 'expired' }).text).toBe('Token ended');
  });
  it('computes the share of the limit in use', () => {
    expect(usagePercent(base)).toBe(8);
    expect(usagePercent({ ...base, note_count: 400 })).toBe(100);
  });
  it('explains a limit that differs from the plain free limit', () => {
    expect(limitReason(base)).toBe('');
    expect(limitReason({ ...base, grandfathered_notes: 400, free_limit: 400 })).toContain('had 400 notes');
    expect(limitReason({ ...base, starter_notes: 160, free_limit: 310 })).toContain('160 notes of the example data');
  });
});
