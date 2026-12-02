// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeCounts, needsPassword, passwordReady, shouldOfferStarter } from './starter';
import type { StarterListing } from '../../types';

const listing = (extra: Partial<StarterListing> = {}): StarterListing => ({
  is_empty: true,
  restore_enabled: true,
  templates: [{ id: 'example', name: 'Example', description: '', counts: {}, size_bytes: 1 }],
  ...extra,
});

describe('shouldOfferStarter', () => {
  it('offers on an empty installation until dismissed', () => {
    expect(shouldOfferStarter(listing(), false)).toBe(true);
    expect(shouldOfferStarter(listing(), true)).toBe(false);
  });
  it('can be asked for again after dismissing', () => {
    expect(shouldOfferStarter(listing(), true, true)).toBe(true);
  });
  it('never offers when data exists, restore is off, nothing is shipped or nothing loaded', () => {
    expect(shouldOfferStarter(listing({ is_empty: false }), false, true)).toBe(false);
    expect(shouldOfferStarter(listing({ restore_enabled: false }), false)).toBe(false);
    expect(shouldOfferStarter(listing({ templates: [] }), false)).toBe(false);
    expect(shouldOfferStarter(null, false)).toBe(false);
  });
});

describe('describeCounts', () => {
  it('lists what is in a template and skips zero or missing counts', () => {
    expect(describeCounts({ counts: { accounts: 62, persons: 81, customers: 0, notes: null } })).toBe('62 accounts · 81 people');
    expect(describeCounts({ counts: { accounts: 1, notes: 1, action_items: 2 } })).toBe('1 account · 1 note · 2 activities');
  });
});

describe('protected templates', () => {
  it('ask for a password only when the template is encrypted', () => {
    expect(needsPassword({ encrypted: true })).toBe(true);
    expect(needsPassword({ encrypted: false })).toBe(false);
    expect(needsPassword({})).toBe(false);
  });
  it('does not accept an empty password', () => {
    expect(passwordReady('')).toBe(false);
    expect(passwordReady('   ')).toBe(false);
    expect(passwordReady('x')).toBe(true);
  });
});
