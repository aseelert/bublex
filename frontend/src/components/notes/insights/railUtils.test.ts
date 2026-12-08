import { describe, expect, it } from 'vitest';
import { extractionHint, fmtSize, initials, isOverdue, normalizeNoteType } from './railUtils';

describe('railUtils', () => {
  it('maps the legacy online type to customer and defaults to internal', () => {
    expect(normalizeNoteType('online')).toBe('customer');
    expect(normalizeNoteType('email')).toBe('email');
    expect(normalizeNoteType(undefined)).toBe('internal');
  });

  it('builds initials from the first two words', () => {
    expect(initials('Alex Morgan Lee')).toBe('AM');
    expect(initials('priya')).toBe('P');
  });

  it('formats file sizes', () => {
    expect(fmtSize(512)).toBe('512 B');
    expect(fmtSize(2048)).toBe('2.0 KB');
    expect(fmtSize(undefined)).toBe('');
  });

  it('does not flag completed or undated items as overdue', () => {
    expect(isOverdue('2000-01-01', 'completed')).toBe(false);
    expect(isOverdue(undefined, 'open')).toBe(false);
    expect(isOverdue('2000-01-01', 'open')).toBe(true);
  });

  it('describes the extraction status', () => {
    expect(extractionHint('indexed')?.label).toBe('indexed');
    expect(extractionHint('failed')?.cls).toBe('text-red-500');
    expect(extractionHint(undefined)).toBeNull();
  });
});
