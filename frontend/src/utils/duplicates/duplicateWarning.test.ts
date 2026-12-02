import { describe, expect, it } from 'vitest';
import type { DuplicateCheckResponse, DuplicateMatch } from '../../services/api/duplicates.api';
import {
  createAnywayLabel,
  duplicateTitle,
  matchDetail,
  matchLabel,
  matchesToWarnAbout,
  useExistingLabel,
} from './duplicateWarning';

const match: DuplicateMatch = { id: 3, title: 'Kickoff', reason: 'very similar text', score: 0.9512, account_name: 'Acme' };

describe('matchesToWarnAbout', () => {
  it('is empty for no response or a disabled feature', () => {
    expect(matchesToWarnAbout(null)).toEqual([]);
    const off: DuplicateCheckResponse = { kind: 'note', enabled: false, matches: [match] };
    expect(matchesToWarnAbout(off)).toEqual([]);
  });

  it('returns the matches when enabled', () => {
    expect(matchesToWarnAbout({ kind: 'note', enabled: true, matches: [match] })).toEqual([match]);
  });
});

describe('wording', () => {
  it('uses singular and plural titles', () => {
    expect(duplicateTitle('person', 1)).toBe('This team member may already exist');
    expect(duplicateTitle('customer', 2)).toBe('2 similar customer contacts already exist');
  });

  it('labels a match by title, then name', () => {
    expect(matchLabel(match)).toBe('Kickoff');
    expect(matchLabel({ id: 4, name: 'Bob', reason: 'same name' })).toBe('Bob');
  });

  it('shows reason, account and rounded similarity, but not 100 percent', () => {
    expect(matchDetail(match)).toBe('very similar text · Acme · 95% similar');
    expect(matchDetail({ id: 1, title: 'x', reason: 'same title', score: 1 })).toBe('same title');
  });

  it('has a button label per kind', () => {
    expect(useExistingLabel('note')).toBe('Open existing');
    expect(useExistingLabel('person')).toBe('Use existing');
    expect(createAnywayLabel('opportunity')).toBe('Add anyway');
    expect(createAnywayLabel('customer')).toBe('Create anyway');
  });
});
