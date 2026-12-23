import { describe, expect, it } from 'vitest';
import type { LatestNewsItem } from '../../services/api';
import { filterNews, groupNews, newsAccounts } from './newsGroups';

const item = (title: string, date: string | null, accounts: LatestNewsItem['accounts'] = [], source = 'Retail weekly'): LatestNewsItem =>
  ({ title, date, accounts, source, link: `https://news.example/${title}`, summary: '' });
const acme = { id: 1, name: 'Acme Retail' };
const harbor = { id: 2, name: 'Harbor Insurance' };
const items = [
  item('New store opens', '2026-12-23', [acme]),
  item('Merger talks', '2026-12-22', [acme, harbor]),
  item('Cloud prices', '2026-12-17'),
  item('Old story', '2026-12-16'),
  item('Undated', null),
];
const all = { query: '', onlyAccounts: false, accountId: null };

describe('filterNews', () => {
  it('finds every word in the headline, source or account name', () => {
    expect(filterNews(items, { ...all, query: 'harbor merger' }).map((i) => i.title)).toEqual(['Merger talks']);
    expect(filterNews(items, { ...all, query: 'harbor store' })).toEqual([]);
    expect(filterNews(items, { ...all, query: 'WEEKLY' })).toHaveLength(5);
  });
  it('keeps headlines about accounts, or about one account', () => {
    expect(filterNews(items, { ...all, onlyAccounts: true })).toHaveLength(2);
    expect(filterNews(items, { ...all, accountId: 2 }).map((i) => i.title)).toEqual(['Merger talks']);
  });
});

it('newsAccounts counts the headlines of each account', () => {
  expect(newsAccounts(items)).toEqual([{ ...acme, count: 2 }, { ...harbor, count: 1 }]);
});

it('groupNews groups by day and leaves empty groups out', () => {
  const groups = groupNews(items, new Date(2026, 11, 23, 9));
  expect(groups.map((g) => [g.label, g.items.map((i) => i.title)])).toEqual([
    ['Today', ['New store opens']], ['Yesterday', ['Merger talks']], ['Last 7 days', ['Cloud prices']],
    ['Older', ['Old story']], ['No date', ['Undated']],
  ]);
  expect(groupNews([], new Date())).toEqual([]);
});
