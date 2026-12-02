import { describe, expect, it } from 'vitest';
import { MAX_CONVERSATIONS, dateTimeLabel, groupByDay, loadHistory, newConversation, remove, saveHistory, titleFrom, upsert, whenLabel } from './agentHistory';
import type { Conversation, Entry } from './agentHistory';

const withEntries = (text: string): Conversation => ({ ...newConversation(), entries: [{ kind: 'user', text }] as Entry[] });

describe('agentHistory', () => {
  it('titles a chat from the first user message, shortened', () => {
    expect(titleFrom([{ kind: 'user', text: 'Create a note for ACME' }])).toBe('Create a note for ACME');
    expect(titleFrom([{ kind: 'user', text: 'x'.repeat(80) }]).endsWith('...')).toBe(true);
    expect(titleFrom([])).toBe('New chat');
  });
  it('does not store empty chats and keeps the newest first', () => {
    expect(upsert([], newConversation())).toEqual([]);
    const a = withEntries('a'); const b = withEntries('b');
    const list = upsert(upsert([], a), b);
    expect(list.map((c) => c.id)).toEqual([b.id, a.id]);
    expect(upsert(list, { ...a, entries: [{ kind: 'user', text: 'a2' }] })[0].title).toBe('a2');
  });
  it('caps the number of chats', () => {
    let list: Conversation[] = [];
    for (let i = 0; i < MAX_CONVERSATIONS + 5; i++) list = upsert(list, withEntries(`m${i}`));
    expect(list).toHaveLength(MAX_CONVERSATIONS);
  });
  it('shortens long tool results before storing', () => {
    const c: Conversation = { ...newConversation(), entries: [{ kind: 'user', text: 'q' }, { kind: 'steps', steps: [{ tool: 't', arguments: {}, ok: true, write: false, result: 'r'.repeat(9000) }] }] };
    const stored = upsert([], c)[0].entries[1] as Extract<Entry, { kind: 'steps' }>;
    expect((stored.steps[0].result ?? '').length).toBeLessThan(4100);
  });
  it('round-trips through storage and survives garbage', () => {
    const mem: Record<string, string> = {};
    const storage = { getItem: (k: string) => mem[k] ?? null, setItem: (k: string, v: string) => { mem[k] = v; } };
    const list = upsert([], withEntries('hello'));
    saveHistory(list, storage);
    expect(loadHistory(storage)[0].title).toBe('hello');
    mem['bublex.agent.history'] = '{not json';
    expect(loadHistory(storage)).toEqual([]);
  });
  it('removes a chat and labels dates', () => {
    const a = withEntries('a');
    expect(remove([a], a.id)).toEqual([]);
    const now = new Date(2026, 10, 25, 15, 0).getTime();
    expect(whenLabel(now - 86400000, now)).toBe('Yesterday');
    expect(whenLabel(now, now).startsWith('Today')).toBe(true);
  });
  it('keeps the creation time on later updates and does not bump it when a chat is only opened', () => {
    const first = upsert([], { ...withEntries('a'), createdAt: 1000 });
    expect(first[0].createdAt).toBe(1000);
    const reopened = upsert(first, { ...first[0] });
    expect(reopened).toBe(first); // same arrays: nothing changed
    const changed = upsert(first, { ...first[0], entries: [...first[0].entries, { kind: 'assistant', text: 'hi' }] });
    expect(changed[0].createdAt).toBe(1000);
    expect(changed[0].updatedAt).toBeGreaterThanOrEqual(first[0].updatedAt);
  });
  it('formats a date and time', () => {
    expect(dateTimeLabel(new Date(2026, 10, 25, 14, 3).getTime())).toMatch(/2026/);
  });
  it('groups chats by day', () => {
    const now = new Date(2026, 10, 25, 15, 0).getTime();
    const at = (daysAgo: number) => ({ ...withEntries(`d${daysAgo}`), updatedAt: now - daysAgo * 86400000 });
    const groups = groupByDay([at(0), at(1), at(3), at(20)], now);
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', 'Last 7 days', 'Earlier']);
    expect(groupByDay([at(0)], now).map((g) => g.label)).toEqual(['Today']);
  });
});
