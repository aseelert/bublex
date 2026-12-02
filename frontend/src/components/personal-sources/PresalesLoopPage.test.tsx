import { copilotPrompt } from './AddActivitiesCard';
import { describe, expect, it } from 'vitest';
import { barRows, ratioText, upcoming } from './PresalesLoopPage';
import { errorText, isBusyConflict, isHttpLink, itemKey, localDate } from './shared';
import { boardsToText, feedWarnings, feedsToText, lastRunText, reportLine, textToBoards, textToFeeds, textToLines } from '../settings/sections/MySourcesSection';

describe('PreSales Loop page helpers', () => {
  it('sorts bars largest first and scales to the largest', () => {
    expect(barRows({ demo: 1, workshop: 4, discovery: 2 })).toEqual([
      { label: 'workshop', value: 4, pct: 100 },
      { label: 'discovery', value: 2, pct: 50 },
      { label: 'demo', value: 1, pct: 25 },
    ]);
    expect(barRows({ a: 3, b: 2, c: 1 }, 2).map((r) => r.label)).toEqual(['a', 'b']);
    expect(barRows({})).toEqual([]);
  });

  it('keeps ties in their original order and handles all-zero counts', () => {
    expect(barRows({ b: 2, a: 2, c: 1 }).map((r) => [r.label, r.pct])).toEqual([['b', 100], ['a', 100], ['c', 50]]);
    expect(barRows({ a: 0, b: 0 }).map((r) => r.pct)).toEqual([0, 0]);
  });

  it('keeps planned items from today and undated ones', () => {
    const items = [{ date: '2026-10-01' }, { date: '2026-10-20' }, { date: null }];
    expect(upcoming(items, '2026-10-16')).toEqual([{ date: '2026-10-20' }, { date: null }]);
    expect(upcoming([{ date: '2026-10-16' }], '2026-10-16')).toEqual([{ date: '2026-10-16' }]);
    expect(upcoming([], '2026-10-16')).toEqual([]);
  });

  it('writes a sync report line', () => {
    expect(reportLine({ notes: 20, activities: 12 })).toBe('notes 20 · activities 12');
    expect(reportLine({})).toBe('nothing');
  });

  it('writes KPI ratios like the PreSales Loop', () => {
    expect(ratioText({ n: 12, d: 17, pct: 71 })).toBe('71% (12 of 17)');
    expect(ratioText({ n: 3, d: 3, pct: null, small_sample: true })).toBe('3 of 3');
    expect(ratioText({ n: 0, d: 0, open: 5, pct: null })).toBe('not decided yet (5 open)');
  });

  it('falls back for missing ratios, a null pct and small samples with a pct', () => {
    expect(ratioText()).toBe('not decided yet');
    expect(ratioText({ n: 0, d: 0, pct: null })).toBe('not decided yet');
    expect(ratioText({ n: 2, d: 5, pct: null })).toBe('2 of 5');
    expect(ratioText({ n: 2, d: 4, pct: 50, small_sample: true })).toBe('2 of 4');
  });

  it('builds the Copilot prompt with the account names', () => {
    const p = copilotPrompt(['Acme Motors', 'Globex']);
    expect(p).toContain('"account": exactly one of: Acme Motors, Globex');
    expect(p).toContain('Answer ONLY with a JSON array');
    expect(copilotPrompt([])).toContain('"account": exactly one of: \n');
  });
});

describe('My sources text fields', () => {
  it('turns feed lines into feeds and back', () => {
    const feeds = textToFeeds('Tech news | https://news.example/x | *\nAcme | https://acme.example/rss | Acme Motors, Globex\nbroken line');
    expect(feeds).toEqual([
      { name: 'Tech news', url: 'https://news.example/x', accounts: ['*'] },
      { name: 'Acme', url: 'https://acme.example/rss', accounts: ['Acme Motors', 'Globex'] },
    ]);
    expect(feedsToText(feeds)).toBe('Tech news | https://news.example/x | *\nAcme | https://acme.example/rss | Acme Motors, Globex');
  });

  it('uses the URL as name when the name is empty and * when no accounts are given', () => {
    expect(textToFeeds(' | https://a.example/rss')).toEqual([{ name: 'https://a.example/rss', url: 'https://a.example/rss', accounts: ['*'] }]);
    expect(textToFeeds('')).toEqual([]);
  });

  it('warns about feeds that are not https', () => {
    expect(feedWarnings(textToFeeds('Old | http://old.example/rss\nOk | https://ok.example/rss'))).toEqual(['Old: not an https URL (http://old.example/rss)']);
  });

  it('turns monday.com board lines into boards and back', () => {
    const boards = textToBoards('1111111111 | Acme Motors\n2222222222 | column:Account\nnot a board');
    expect(boards).toEqual([{ id: '1111111111', account: 'Acme Motors' }, { id: '2222222222', account_column: 'Account' }]);
    expect(boardsToText(boards)).toBe('1111111111 | Acme Motors\n2222222222 | column:Account');
    expect(textToBoards('3333333333')).toEqual([{ id: '3333333333', account: '' }]);
  });

  it('splits folder lists into trimmed non-empty lines', () => {
    expect(textToLines(' ~/wiki \n\n/data/decks ')).toEqual(['~/wiki', '/data/decks']);
  });

  it('describes the last scheduled run', () => {
    expect(lastRunText()).toBe('never');
    expect(lastRunText({ ok: false, error: 'disk full' })).toBe('failed: disk full');
    expect(lastRunText({ ok: false })).toBe('failed: see the log');
    expect(lastRunText({ ok: true, sync: { created: { notes: 2 }, updated: {} } })).toBe('new notes 2 · updated nothing');
    expect(lastRunText({ ok: true, commands: [{ command: 'a', ok: false, seconds: 1 }, { command: 'b', ok: true, seconds: 1 }] }))
      .toBe('new nothing · updated nothing · 1 pre-sync command(s) failed');
  });
});

describe('shared personal sources helpers', () => {
  it('reads the backend detail or falls back', () => {
    expect(errorText({ response: { data: { detail: 'A sync is already running' } } }, 'x')).toBe('A sync is already running');
    expect(errorText(new Error('boom'), 'fallback')).toBe('fallback');
    expect(isBusyConflict({ response: { status: 409 } })).toBe(true);
    expect(isBusyConflict({ response: { status: 500 } })).toBe(false);
  });

  it('only accepts http(s) links', () => {
    expect(isHttpLink('https://news.example/a')).toBe(true);
    expect(isHttpLink('HTTP://news.example/a')).toBe(true);
    expect(isHttpLink('javascript:alert(1)')).toBe(false);
    expect(isHttpLink('/wiki/x')).toBe(false);
    expect(isHttpLink('')).toBe(false);
  });

  it('keys items by link, else by date and title', () => {
    expect(itemKey({ link: 'https://a.example', date: '2026-10-01', title: 'A' })).toBe('https://a.example');
    expect(itemKey({ link: '', date: '2026-10-01', title: 'A' })).toBe('2026-10-01|A');
    expect(itemKey({ date: null, title: 'A' })).toBe('|A');
  });

  it('gives the local calendar date, not the UTC one', () => {
    expect(localDate(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05');
  });
});
