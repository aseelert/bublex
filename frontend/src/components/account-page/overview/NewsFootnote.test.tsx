import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import NewsFootnote from './NewsFootnote';

const feeds = Array.from({ length: 68 }, (_, i) => `Secret Feed Name ${i}`);

describe('NewsFootnote', () => {
  it('shows a count and a link to My sources, never the feed names', () => {
    render(<MemoryRouter><NewsFootnote sources={feeds} fetchedAt="2026-11-10T13:49:40+00:00" errors={[{ feed: 'Secret Feed Name 3', error: 'HTTP 500' }]} /></MemoryRouter>);
    const text = screen.getByTestId('news-footnote').textContent ?? '';
    expect(text).toContain('News from 68 public feeds');
    expect(text).toContain('2026-11-10 13:49 UTC');
    expect(text).toContain('1 feed not reachable');
    expect(text).not.toContain('Secret Feed Name');
    expect(screen.getByRole('link', { name: 'Manage feeds in My sources' }).getAttribute('href')).toBe('/settings?section=my-sources&tab=news');
  });
  it('says "1 public feed" for one feed and shows no failure text when all work', () => {
    render(<MemoryRouter><NewsFootnote sources={['A']} fetchedAt="2026-11-10T13:49:40+00:00" errors={[]} /></MemoryRouter>);
    expect(screen.getByTestId('news-footnote').textContent).toContain('News from 1 public feed,');
    expect(screen.getByTestId('news-footnote').textContent).not.toContain('not reachable');
  });
});
