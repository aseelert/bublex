import { describe, expect, it } from 'vitest';
import {
  charInfo, computeAccountStats, contactBucket, countByFilter, filterContacts, historyFor,
  loadLastContact, loadPrefs, reconcilePrefs, saveLastContact, savePrefs, sortAccounts,
} from './linkedinLogic';
import type { LinkedInContact, LinkedInOutreach } from '../../services/api/linkedin.api';

const contact = (id: number, name: string, status: LinkedInContact['status'], title = ''): LinkedInContact => ({
  id, account_id: 1, name, title, status, outreaches: [],
});
const outreach = (id: number, contact_id: number, created_at: string, account_id = 1): LinkedInOutreach => ({
  id, account_id, contact_id, message: 'hi', created_at,
});

const contacts = [
  contact(1, 'Priya Nair', null, 'Head of Data'),
  contact(2, 'Marco Bell', 'sent', 'CTO'),
  contact(3, 'Lena Fox', 'responded', 'VP Engineering'),
  contact(4, 'Omar Diaz', 'ghosted'),
  contact(5, 'Ana Wu', 'accepted'),
];

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } };
}

describe('contact filters', () => {
  it('buckets statuses', () => {
    expect(contactBucket(null)).toBe('todo');
    expect(contactBucket('sent')).toBe('sent');
    expect(contactBucket('accepted')).toBe('sent');
    expect(contactBucket('ghosted')).toBe('sent');
    expect(contactBucket('responded')).toBe('replied');
  });
  it('counts per filter', () => {
    expect(countByFilter(contacts)).toEqual({ all: 5, todo: 1, sent: 3, replied: 1 });
  });
  it('filters by chip and search (name or title)', () => {
    expect(filterContacts(contacts, { filter: 'todo' }).map(c => c.id)).toEqual([1]);
    expect(filterContacts(contacts, { filter: 'sent' }).map(c => c.id)).toEqual([2, 4, 5]);
    expect(filterContacts(contacts, { query: 'cto' }).map(c => c.id)).toEqual([2]);
    expect(filterContacts(contacts, { query: ' nair ', filter: 'todo' }).map(c => c.id)).toEqual([1]);
    expect(filterContacts(contacts, { query: 'nair', filter: 'replied' })).toEqual([]);
  });
});

describe('charInfo', () => {
  it('counts against a limit', () => {
    expect(charInfo('a'.repeat(250), 300)).toMatchObject({ count: 250, over: false, remaining: 50 });
    expect(charInfo('a'.repeat(301), 300)).toMatchObject({ over: true, remaining: -1, ratio: 1 });
  });
  it('has no limit by default', () => {
    expect(charInfo('hello', null)).toMatchObject({ count: 5, limit: null, over: false, remaining: null });
  });
});

describe('history', () => {
  const list = [outreach(1, 1, '2026-01-02 10:00:00'), outreach(2, 2, '2026-01-05 10:00:00'), outreach(3, 1, '2026-01-09 10:00:00')];
  it('sorts newest first and filters by contact', () => {
    expect(historyFor(list, null).map(o => o.id)).toEqual([3, 2, 1]);
    expect(historyFor(list, 1).map(o => o.id)).toEqual([3, 1]);
  });
});

describe('account stats and sorting', () => {
  const cs = [
    { account_id: 1, status: 'sent' as const }, { account_id: 1, status: 'responded' as const },
    { account_id: 1, status: null }, { account_id: 2, status: null },
  ];
  const os = [
    { account_id: 1, created_at: '2026-02-01 08:00:00' }, { account_id: 1, created_at: '2026-03-01 08:00:00' },
  ];
  it('computes counts and last outreach', () => {
    expect(computeAccountStats(1, cs, os)).toEqual({ contacts: 3, sent: 2, replied: 1, lastOutreach: '2026-03-01 08:00:00' });
    expect(computeAccountStats(2, cs, os)).toEqual({ contacts: 1, sent: 0, replied: 0, lastOutreach: null });
  });
  it('sorts by recent, contacts and not started', () => {
    const items = [
      { name: 'Acme Retail', stats: computeAccountStats(1, cs, os) },
      { name: 'Birch Foods', stats: computeAccountStats(2, cs, os) },
      { name: 'Cobalt Energy', stats: computeAccountStats(3, cs, os) },
    ];
    expect(sortAccounts(items, 'recent').map(i => i.name)).toEqual(['Acme Retail', 'Birch Foods', 'Cobalt Energy']);
    expect(sortAccounts(items, 'contacts').map(i => i.name)).toEqual(['Acme Retail', 'Birch Foods', 'Cobalt Energy']);
    expect(sortAccounts(items, 'notstarted').map(i => i.name)).toEqual(['Birch Foods', 'Cobalt Energy', 'Acme Retail']);
  });
});

describe('remembered choices', () => {
  it('round-trips and ignores garbage', () => {
    const s = memoryStorage();
    savePrefs({ promptId: 'p1', templateIds: ['t1'], language: 'en' }, s);
    expect(loadPrefs(s)).toEqual({ promptId: 'p1', templateIds: ['t1'], language: 'en' });
    expect(loadPrefs(memoryStorage({ linkedinOutreachPrefs: 'not json' }))).toEqual({});
    expect(loadPrefs(memoryStorage({ linkedinOutreachPrefs: '{"language":"fr","templateIds":[1,"a"]}' }))).toEqual({ templateIds: ['a'] });
  });
  it('drops ids that were removed in Settings', () => {
    const r = reconcilePrefs({ promptId: 'gone', templateIds: ['t1', 'x'], productIds: ['y'] }, { promptIds: ['p1', 'p2'], templateIds: ['t1'], productIds: [] });
    expect(r).toEqual({ promptId: 'p1', templateIds: ['t1'], productIds: [] });
  });
  it('remembers the last contact per account', () => {
    const s = memoryStorage();
    saveLastContact(1, 7, s);
    saveLastContact(2, 9, s);
    expect(loadLastContact(1, s)).toBe(7);
    saveLastContact(1, null, s);
    expect(loadLastContact(1, s)).toBeNull();
    expect(loadLastContact(2, s)).toBe(9);
  });
});
