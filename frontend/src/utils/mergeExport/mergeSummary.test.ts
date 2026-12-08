import { describe, expect, it } from 'vitest';
import { describeMoved, mergeConfirmText, unmappedColumns } from './mergeSummary';

describe('mergeSummary', () => {
  it('lists only what moves', () => {
    expect(describeMoved({ notes: 2, activities: 0, team: 1, fields_filled: 3 })).toEqual(['2 notes', '1 team members']);
  });
  it('states what happens to the originals', () => {
    expect(mergeConfirmText('Alex Morgan', ['A. Morgan'], { notes: 1 }, 'archive')).toContain('can be restored');
    expect(mergeConfirmText('Alex Morgan', ['A. Morgan'], {}, 'delete')).toContain('deleted permanently');
    expect(mergeConfirmText('Alex Morgan', ['A. Morgan'], {}, 'keep')).toContain('Nothing needs to move');
  });
  it('finds columns not used by the mapping', () => {
    expect(unmappedColumns(['A', 'B', 'C'], { account: 'A', people: { B: 'Lead' } })).toEqual(['C']);
  });
});
