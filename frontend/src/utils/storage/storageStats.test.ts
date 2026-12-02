import { describe, it, expect } from 'vitest';
import { formatBytes, sharePercent, stackSegments, rankTables, storageHints } from './storageStats';

describe('storageStats', () => {
  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(126259200)).toBe('120 MB');
    expect(formatBytes(null)).toBe('0 B');
  });
  it('computes shares safely', () => {
    expect(sharePercent(1, 4)).toBe(25);
    expect(sharePercent(1, 0)).toBe(0);
    expect(sharePercent(5, 4)).toBe(100);
  });
  it('stack segments add up to 100', () => {
    const s = stackSegments(900, 50, 50);
    expect(s.reduce((a, x) => a + x.pct, 0)).toBeCloseTo(100, 5);
    expect(stackSegments(0, 0, 0).every((x) => x.pct === 0)).toBe(true);
  });
  it('ranks tables by size', () => {
    const t = (name: string, total: number) => ({ name, rows: 1, table_bytes: total, index_bytes: 0, total_bytes: total, indexes: [] });
    const r = rankTables([t('a', 10), t('b', 90)], 5);
    expect(r[0].name).toBe('b');
    expect(r[0].share).toBe(90);
  });
  it('hints', () => {
    expect(storageHints(4194304, 0, 100)[0]).toContain('4 MB can be reclaimed');
    expect(storageHints(0, 90, 100)).toEqual(['Most of the space is attachments; text notes are small.']);
    expect(storageHints(0, 1, 100)).toEqual([]);
  });
});
