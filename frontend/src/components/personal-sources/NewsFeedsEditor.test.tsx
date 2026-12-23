import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NewsFeed } from '../../services/api';
import NewsFeedsEditor from './NewsFeedsEditor';

const api = vi.hoisted(() => ({ checkNewsFeed: vi.fn() }));
vi.mock('../../services/api', () => api);

const FEEDS: NewsFeed[] = [{ name: 'Harbor Insurance', url: 'https://x.example/h', accounts: ['HARBOR INSURANCE'] }];

describe('NewsFeedsEditor', () => {
  beforeEach(() => {
    api.checkNewsFeed.mockReset();
    api.checkNewsFeed.mockResolvedValue({ ok: true, items: 12, latest_title: 'Headline', latest_date: '2026-11-10' });
  });

  it('says that changes are saved automatically and shows the save state', () => {
    const { rerender } = render(<NewsFeedsEditor feeds={FEEDS} onChange={vi.fn()} enabled saveState="idle" />);
    expect(screen.getByText('Changes are saved automatically')).toBeTruthy();
    rerender(<NewsFeedsEditor feeds={FEEDS} onChange={vi.fn()} enabled saveState="saving" />);
    expect(screen.getByText('Saving…')).toBeTruthy();
    rerender(<NewsFeedsEditor feeds={FEEDS} onChange={vi.fn()} enabled saveState="saved" />);
    expect(screen.getByText('Saved')).toBeTruthy();
    rerender(<NewsFeedsEditor feeds={FEEDS} onChange={vi.fn()} enabled saveState="error" />);
    expect(screen.getByText('Not saved')).toBeTruthy();
  });

  it('removing a feed reports the new list at once', () => {
    const onChange = vi.fn();
    render(<NewsFeedsEditor feeds={FEEDS} onChange={onChange} enabled />);
    fireEvent.click(screen.getByLabelText('Remove feed Harbor Insurance'));
    expect(onChange).toHaveBeenCalledWith([]);
  });

  it('adds a typed RSS or Atom address after checking it', async () => {
    const onChange = vi.fn();
    render(<NewsFeedsEditor feeds={[]} onChange={onChange} enabled />);
    fireEvent.change(screen.getByLabelText('New feed address'), { target: { value: 'https://blog.example/feed/atom.xml' } });
    fireEvent.click(screen.getByRole('button', { name: /check and add/i }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(api.checkNewsFeed).toHaveBeenCalledWith('https://blog.example/feed/atom.xml');
    expect(onChange.mock.calls[0][0]).toEqual([{ name: 'blog.example', url: 'https://blog.example/feed/atom.xml', accounts: ['*'] }]);
  });

  it('adds the feed a web page names, not the page', async () => {
    const onChange = vi.fn();
    api.checkNewsFeed.mockResolvedValue({ ok: true, items: 3, feed_url: 'https://news.example/rss.xml' });
    render(<NewsFeedsEditor feeds={FEEDS} onChange={onChange} enabled />);
    fireEvent.change(screen.getByLabelText('New feed address'), { target: { value: 'https://news.example/' } });
    fireEvent.click(screen.getByRole('button', { name: /check and add/i }));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.calls[0][0][1]).toEqual({ name: 'news.example', url: 'https://news.example/rss.xml', accounts: ['*'] });
  });

  it('does not add the feed of a web page twice', async () => {
    const onChange = vi.fn();
    api.checkNewsFeed.mockResolvedValue({ ok: true, items: 3, feed_url: FEEDS[0].url });
    render(<NewsFeedsEditor feeds={FEEDS} onChange={onChange} enabled />);
    fireEvent.change(screen.getByLabelText('New feed address'), { target: { value: 'https://x.example/' } });
    fireEvent.click(screen.getByRole('button', { name: /check and add/i }));
    await screen.findByText(/already in the list/);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Check replaces the address of a web page by its feed', async () => {
    const onChange = vi.fn();
    api.checkNewsFeed.mockResolvedValue({ ok: true, items: 3, feed_url: 'https://news.example/rss.xml' });
    render(<NewsFeedsEditor feeds={[{ name: 'News', url: 'https://news.example/', accounts: ['*'] }]} onChange={onChange} enabled />);
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith([{ name: 'News', url: 'https://news.example/rss.xml', accounts: ['*'] }]));
  });

  it('hints when the address looks like a web page', () => {
    render(<NewsFeedsEditor feeds={[]} onChange={vi.fn()} enabled />);
    fireEvent.change(screen.getByLabelText('New feed address'), { target: { value: 'https://a.example/news.html' } });
    expect(screen.getByText(/looks like a web page/i)).toBeTruthy();
  });

  describe('Google News for accounts', () => {
    const names = ['HARBOR INSURANCE', 'NORTHWIND', 'GRANITE', 'General Activities'];

    it('lists only the accounts without a feed of their own, never General Activities', () => {
      render(<NewsFeedsEditor feeds={FEEDS} onChange={vi.fn()} enabled accountNames={names} />);
      fireEvent.click(screen.getByText('Google News for accounts'));
      const picker = within(screen.getByTestId('google-news-picker'));
      expect(picker.getByLabelText('NORTHWIND')).toBeTruthy();
      expect(picker.getByLabelText('GRANITE')).toBeTruthy();
      expect(picker.queryByLabelText('HARBOR INSURANCE')).toBeNull();
      expect(picker.queryByLabelText('General Activities')).toBeNull();
    });

    it('adds one Google News feed per chosen account in one click, then tries each address', async () => {
      const onChange = vi.fn();
      render(<NewsFeedsEditor feeds={FEEDS} onChange={onChange} enabled accountNames={names} />);
      fireEvent.click(screen.getByText('Google News for accounts'));
      fireEvent.click(screen.getByText('Select all without a feed'));
      fireEvent.click(screen.getByRole('button', { name: /add google news for 2 accounts/i }));
      await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
      const list = onChange.mock.calls[0][0] as NewsFeed[];
      expect(list).toHaveLength(3);
      expect(list.slice(1).map((f) => f.accounts)).toEqual([['NORTHWIND'], ['GRANITE']]);
      expect(list[1].url).toBe('https://news.google.com/rss/search?q=Northwind&hl=de&gl=DE&ceid=DE%3Ade');
      await waitFor(() => expect(api.checkNewsFeed).toHaveBeenCalledTimes(2));
    });

    it('does nothing without a selection', () => {
      const onChange = vi.fn();
      render(<NewsFeedsEditor feeds={[]} onChange={onChange} enabled accountNames={names} />);
      fireEvent.click(screen.getByText('Google News for accounts'));
      expect(screen.getByRole('button', { name: /add google news/i }).hasAttribute('disabled')).toBe(true);
    });
  });
});
