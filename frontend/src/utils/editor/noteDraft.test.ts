// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  DRAFT_KEY_PREFIX,
  DRAFT_MAX_CHARS,
  DRAFT_TTL_MS,
  classifyDraft,
  describeDraftTime,
  draftKey,
  fieldsEqual,
  makeDraft,
  parseDraft,
  parseServerTime,
  purgeExpiredDrafts,
  readDraft,
  removeDraft,
  serializeDraft,
  writeDraft,
  type DraftFields,
  type DraftStorage,
} from './noteDraft';

const fields = (over: Partial<DraftFields> = {}): DraftFields => ({
  title: 'Weekly sync',
  content: 'Agenda\n- item',
  dueDate: '2026-10-08',
  meetingType: 'internal',
  locationCity: '',
  locationAddress: '',
  selectedPersons: [2, 1],
  selectedCustomers: [],
  selectedTags: ['b', 'a'],
  ...over,
});

const NOW = Date.UTC(2026, 9, 8, 12, 0, 0);

/** In-memory Storage; `limit` = max characters in total (to simulate a full browser). */
function fakeStorage(limit = Infinity): DraftStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  const size = () => [...data.entries()].reduce((n, [k, v]) => n + k.length + v.length, 0);
  return {
    data,
    get length() { return data.size; },
    key: (i) => [...data.keys()][i] ?? null,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => {
      const prev = data.get(k);
      const other = size() - (prev !== undefined ? k.length + prev.length : 0);
      if (other + k.length + v.length > limit) throw new Error('QuotaExceededError');
      data.set(k, v);
    },
    removeItem: (k) => { data.delete(k); },
  };
}

describe('draftKey', () => {
  it('is one per note, per account for new notes, per source for duplicates', () => {
    expect(draftKey({ accountId: 5, noteId: 12 })).toBe(`${DRAFT_KEY_PREFIX}note.12`);
    expect(draftKey({ accountId: 5 })).toBe(`${DRAFT_KEY_PREFIX}new.5`);
    expect(draftKey({ accountId: 5, noteId: null })).toBe(`${DRAFT_KEY_PREFIX}new.5`);
    expect(draftKey({ accountId: 5, duplicateFromId: 9 })).toBe(`${DRAFT_KEY_PREFIX}dup.9`);
  });
});

describe('fieldsEqual', () => {
  it('ignores order of people and tags, trailing blanks and line endings', () => {
    expect(fieldsEqual(fields(), fields({ selectedPersons: [1, 2], selectedTags: ['a', 'b'] }))).toBe(true);
    expect(fieldsEqual(fields(), fields({ content: 'Agenda  \r\n- item\n\n' }))).toBe(true);
    expect(fieldsEqual(fields(), fields({ title: '  Weekly sync ' }))).toBe(true);
  });
  it('sees real edits', () => {
    expect(fieldsEqual(fields(), fields({ content: 'Agenda\n- item 2' }))).toBe(false);
    expect(fieldsEqual(fields(), fields({ selectedTags: ['a'] }))).toBe(false);
    expect(fieldsEqual(fields(), fields({ meetingType: 'customer' }))).toBe(false);
  });
});

describe('serialize and parse', () => {
  it('round-trips a draft', () => {
    const draft = makeDraft('k', fields(), '2026-10-08T10:00:00', NOW);
    expect(parseDraft(serializeDraft(draft), NOW)).toEqual(draft);
  });
  it('ignores missing, damaged or foreign data', () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft('')).toBeNull();
    expect(parseDraft('not json')).toBeNull();
    expect(parseDraft('[]')).toBeNull();
    expect(parseDraft(JSON.stringify({ v: 99, key: 'k', savedAt: NOW, baseUpdatedAt: null, fields: fields() }), NOW)).toBeNull();
    expect(parseDraft(JSON.stringify({ v: 1, key: 'k', savedAt: NOW, baseUpdatedAt: null, fields: { ...fields(), selectedTags: 'x' } }), NOW)).toBeNull();
    expect(parseDraft(JSON.stringify({ v: 1, key: 'k', savedAt: 'yesterday', baseUpdatedAt: null, fields: fields() }), NOW)).toBeNull();
  });
  it('expires drafts after 30 days', () => {
    const draft = makeDraft('k', fields(), null, NOW);
    expect(parseDraft(serializeDraft(draft), NOW + DRAFT_TTL_MS)).not.toBeNull();
    expect(parseDraft(serializeDraft(draft), NOW + DRAFT_TTL_MS + 1)).toBeNull();
  });
});

describe('parseServerTime', () => {
  it('treats zone-less server times as UTC', () => {
    expect(parseServerTime('2026-10-08T10:00:00')).toBe(Date.UTC(2026, 9, 8, 10));
    expect(parseServerTime('2026-10-08T10:00:00Z')).toBe(Date.UTC(2026, 9, 8, 10));
    expect(parseServerTime('2026-10-08T12:00:00+02:00')).toBe(Date.UTC(2026, 9, 8, 10));
    expect(parseServerTime('garbage')).toBeNull();
    expect(parseServerTime(null)).toBeNull();
  });
});

describe('classifyDraft', () => {
  const saved = fields({ content: 'Agenda' });
  const server = { fields: saved, updatedAt: '2026-10-08T10:00:00', isNewNote: false };

  it('offers nothing without a draft, for an expired one, or one equal to the saved note', () => {
    expect(classifyDraft(null, server, NOW)).toEqual({ kind: 'none', reason: 'no-draft' });
    const old = makeDraft('k', fields(), '2026-10-08T10:00:00', NOW - DRAFT_TTL_MS - 5);
    expect(classifyDraft(old, server, NOW)).toEqual({ kind: 'none', reason: 'expired' });
    const same = makeDraft('k', fields({ content: 'Agenda', selectedPersons: [1, 2], selectedTags: ['a', 'b'] }), '2026-10-08T10:00:00', NOW);
    expect(classifyDraft(same, { ...server, fields: fields({ content: 'Agenda', selectedPersons: [1, 2], selectedTags: ['a', 'b'] }) }, NOW))
      .toEqual({ kind: 'none', reason: 'same-as-saved' });
  });

  it('offers a restore when the saved note did not change since the draft was started', () => {
    const draft = makeDraft('k', fields(), '2026-10-08T10:00:00', NOW);
    expect(classifyDraft(draft, server, NOW)).toEqual({ kind: 'restore' });
  });

  it('reports a conflict when the saved note is newer than the draft base', () => {
    const draft = makeDraft('k', fields(), '2026-10-08T09:00:00', NOW);
    expect(classifyDraft(draft, server, NOW)).toEqual({ kind: 'conflict', serverUpdatedAt: '2026-10-08T10:00:00' });
  });

  it('does not offer an empty draft of a new note', () => {
    const empty = makeDraft('k', fields({ title: '', content: '  ' }), null, NOW);
    const newServer = { fields: fields({ title: '', content: '', selectedPersons: [], selectedTags: [] }), updatedAt: null, isNewNote: true };
    expect(classifyDraft(empty, newServer, NOW)).toEqual({ kind: 'none', reason: 'empty' });
    const typed = makeDraft('k', fields({ title: 'Idea' }), null, NOW);
    expect(classifyDraft(typed, newServer, NOW)).toEqual({ kind: 'restore' });
  });
});

describe('describeDraftTime', () => {
  it('says today for the same day and the date otherwise', () => {
    const now = new Date(2026, 9, 8, 15, 0).getTime();
    expect(describeDraftTime(new Date(2026, 9, 8, 9, 5).getTime(), now)).toBe('today 09:05');
    expect(describeDraftTime(new Date(2026, 9, 3, 14, 32).getTime(), now)).toBe('3 Oct 14:32');
  });
});

describe('draft store', () => {
  it('writes, reads and removes', () => {
    const s = fakeStorage();
    const draft = makeDraft(draftKey({ accountId: 1, noteId: 3 }), fields(), 'x', NOW);
    expect(writeDraft(s, draft, NOW)).toBe('ok');
    expect(readDraft(s, draft.key, NOW)).toEqual(draft);
    removeDraft(s, draft.key);
    expect(readDraft(s, draft.key, NOW)).toBeNull();
  });

  it('works without storage', () => {
    const draft = makeDraft('k', fields(), null, NOW);
    expect(writeDraft(null, draft, NOW)).toBe('unavailable');
    expect(readDraft(null, 'k', NOW)).toBeNull();
    expect(() => removeDraft(null, 'k')).not.toThrow();
    expect(purgeExpiredDrafts(null, NOW)).toBe(0);
  });

  it('survives a storage that throws on every call', () => {
    const broken: DraftStorage = {
      get length(): number { throw new Error('blocked'); },
      key: () => { throw new Error('blocked'); },
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    const draft = makeDraft('bublex.noteDraft.x', fields(), null, NOW);
    expect(writeDraft(broken, draft, NOW)).toBe('full');
    expect(readDraft(broken, draft.key, NOW)).toBeNull();
    expect(() => removeDraft(broken, draft.key)).not.toThrow();
    expect(purgeExpiredDrafts(broken, NOW)).toBe(0);
  });

  it('drops expired and damaged drafts', () => {
    const s = fakeStorage();
    s.setItem(`${DRAFT_KEY_PREFIX}note.1`, serializeDraft(makeDraft(`${DRAFT_KEY_PREFIX}note.1`, fields(), null, NOW - DRAFT_TTL_MS - 1)));
    s.setItem(`${DRAFT_KEY_PREFIX}note.2`, '{broken');
    s.setItem(`${DRAFT_KEY_PREFIX}note.3`, serializeDraft(makeDraft(`${DRAFT_KEY_PREFIX}note.3`, fields(), null, NOW)));
    s.setItem('unrelated', 'keep me');
    expect(purgeExpiredDrafts(s, NOW)).toBe(2);
    expect([...s.data.keys()].sort()).toEqual([`${DRAFT_KEY_PREFIX}note.3`, 'unrelated']);
    expect(readDraft(s, `${DRAFT_KEY_PREFIX}note.1`, NOW)).toBeNull();
  });

  it('makes room by removing the oldest other draft when the browser is full', () => {
    const mk = (id: number, at: number) => makeDraft(`${DRAFT_KEY_PREFIX}note.${id}`, fields({ content: 'x'.repeat(200) }), null, at);
    const one = serializeDraft(mk(1, NOW)).length + `${DRAFT_KEY_PREFIX}note.1`.length;
    const s = fakeStorage(one * 2 + 10); // room for two drafts
    expect(writeDraft(s, mk(1, NOW - 3000), NOW)).toBe('ok');
    expect(writeDraft(s, mk(2, NOW - 2000), NOW)).toBe('ok');
    expect(writeDraft(s, mk(3, NOW - 1000), NOW)).toBe('ok');
    expect(s.getItem(`${DRAFT_KEY_PREFIX}note.1`)).toBeNull(); // oldest went
    expect(s.getItem(`${DRAFT_KEY_PREFIX}note.2`)).not.toBeNull();
    expect(s.getItem(`${DRAFT_KEY_PREFIX}note.3`)).not.toBeNull();
  });

  it('reports full when even an empty store cannot hold the draft, and keeps foreign keys', () => {
    const s = fakeStorage(50);
    s.setItem('unrelated', 'x');
    const draft = makeDraft(`${DRAFT_KEY_PREFIX}note.1`, fields({ content: 'y'.repeat(500) }), null, NOW);
    expect(writeDraft(s, draft, NOW)).toBe('full');
    expect(s.getItem('unrelated')).toBe('x');
  });

  it('does not store an oversized draft', () => {
    const s = fakeStorage();
    const draft = makeDraft('k', fields({ content: 'z'.repeat(DRAFT_MAX_CHARS + 1) }), null, NOW);
    expect(writeDraft(s, draft, NOW)).toBe('too-large');
    expect(s.data.size).toBe(0);
  });
});
