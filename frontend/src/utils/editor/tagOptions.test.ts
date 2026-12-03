import { describe, expect, it } from 'vitest';
import { allTagOptions, canonicalTag, groupTagOptions } from './tagOptions';

describe('tag options', () => {
  const counts = { Analytics: 12, 'Data platform': 30, kafka: 3, 'Edge AI': 1, analytics: 2 };
  const all = allTagOptions(counts, ['Security', 'Analytics'], []);

  it('orders by use, merges case variants and adds unused built-ins last', () => {
    expect(all.map((o) => o.tag)).toEqual(['Data platform', 'Analytics', 'kafka', 'Edge AI', 'Security']);
    expect(all.find((o) => o.tag === 'Analytics')?.count).toBe(14);
  });

  it('a new tag (used once) is an option right away', () => {
    expect(all.some((o) => o.tag === 'Edge AI')).toBe(true);
    expect(allTagOptions({}, [], ['Fresh tag']).map((o) => o.tag)).toEqual(['Fresh tag']);
  });

  it('shows the most used first and the rest under more, without selected tags', () => {
    const g = groupTagOptions(all, ['data platform'], '', 2);
    expect(g.top.map((o) => o.tag)).toEqual(['Analytics', 'kafka']);
    expect(g.more.map((o) => o.tag)).toEqual(['Edge AI', 'Security']);
  });

  it('search shows every match, prefix matches first', () => {
    const g = groupTagOptions(allTagOptions({ 'Big data': 5, Database: 1, 'Data platform': 2 }), [], 'data');
    expect(g.top.map((o) => o.tag)).toEqual(['Data platform', 'Database', 'Big data']);
    expect(g.more).toEqual([]);
  });

  it('typed text keeps the spelling of an existing tag', () => {
    expect(canonicalTag(' analytics ', all)).toBe('Analytics');
    expect(canonicalTag('Brand new', all)).toBe('Brand new');
  });
});
