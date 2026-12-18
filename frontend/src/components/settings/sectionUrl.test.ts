// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sectionFromSearch } from './sectionUrl';

describe('sectionFromSearch', () => {
  it('opens the SQLite browser for ?section=databases', () => {
    expect(sectionFromSearch('?section=databases')).toBe('databases-sqlite');
  });
  it('keeps other deep links and falls back to the overview', () => {
    expect(sectionFromSearch('?section=ai')).toBe('ai');
    expect(sectionFromSearch('?section=debug')).toBe('debug');
    expect(sectionFromSearch('?section=nope')).toBe('overview');
    expect(sectionFromSearch('')).toBe('overview');
  });
});
