// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  archiveSentences, confirmNameMatches, contentSummary, deleteSentences, formatArchiveDate,
  impactWarnings, joinList, plural, purgeSentences,
} from './archivePlan';
import type { AccountImpact } from '../../services/api/archive.api';

const impact = (over: Partial<AccountImpact['counts']> = {}, other: AccountImpact['other_accounts_links'] = {}): AccountImpact => ({
  account: { id: 1, name: 'Acme', archived_at: null },
  counts: { notes: 12, notes_sensitive: 0, note_versions: 30, activities: 5, activities_open: 0, opportunities: 1, files: 4,
    team: 3, customers: 2, linkedin_contacts: 0, recurring_activities: 0, ...over },
  other_accounts_links: other,
});

describe('confirmNameMatches', () => {
  it('ignores surrounding spaces', () => {
    expect(confirmNameMatches('  Acme Corp ', 'Acme Corp')).toBe(true);
  });
  it('is case sensitive', () => {
    expect(confirmNameMatches('acme corp', 'Acme Corp')).toBe(false);
  });
  it('keeps inner spaces significant and rejects empty', () => {
    expect(confirmNameMatches('Acme  Corp', 'Acme Corp')).toBe(false);
    expect(confirmNameMatches('', '')).toBe(false);
  });
});

describe('wording', () => {
  it('pluralises and joins', () => {
    expect(plural(1, 'note')).toBe('1 note');
    expect(plural(2, 'activity', 'activities')).toBe('2 activities');
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c');
    expect(joinList(['a', 'b'])).toBe('a and b');
  });
  it('summarises content with the real counts', () => {
    expect(contentSummary({ notes: 12, activities: 1, opportunities: 0 })).toBe('12 notes, 1 activity and 0 opportunities');
  });
  it('archive says everything stays; purge lists what is deleted', () => {
    expect(archiveSentences(impact()).join(' ')).toContain('12 notes');
    const p = purgeSentences(impact()).join(' ');
    expect(p).toContain('12 notes (with 30 versions)');
    expect(p).toContain('3 team members and 2 customer contacts');
    expect(p).toContain('backup');
    expect(deleteSentences(impact()).join(' ')).toContain('Nothing can be restored');
  });
  it('mentions links to other accounts only when there are some', () => {
    expect(purgeSentences(impact()).join(' ')).not.toContain('other accounts');
    expect(purgeSentences(impact({}, { notes_linked_to_other_accounts: 2 })).join(' ')).toContain('2 notes also mention other accounts');
  });
  it('warns about sensitive notes and open activities', () => {
    expect(impactWarnings(impact())).toEqual([]);
    expect(impactWarnings(impact({ notes_sensitive: 1, activities_open: 2 }))).toEqual([
      '1 note is marked sensitive.', '2 activities are still open.',
    ]);
  });
});

describe('formatArchiveDate', () => {
  it('formats DD.MM.YYYY and tolerates bad input', () => {
    expect(formatArchiveDate('2026-03-07T10:00:00')).toBe('07.03.2026');
    expect(formatArchiveDate(null)).toBe('');
    expect(formatArchiveDate('nope')).toBe('');
  });
});
