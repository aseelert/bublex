/**
 * Local drafts of the note editor (BL-010).
 *
 * While a note is edited, the editor mirrors its unsaved state into the browser (localStorage), so
 * a crash, a reload or an accidental close does not lose the text. These functions are pure (the
 * storage is passed in) so they can be tested without a browser:
 *
 *  - key / serialise / parse a draft (damaged or foreign data is ignored, drafts expire after 30 days)
 *  - compare a draft with the server version and decide what to offer: nothing, restore, or
 *    "conflict" (the saved note changed after the draft was started: both choices are shown, a newer
 *    saved version is never overwritten silently)
 *  - a quota-safe store: every access is wrapped, old drafts are evicted when the browser is full,
 *    and the editor keeps working when storage is unavailable
 *
 * Drafts live only in this browser, in clear text, like the note content already does.
 */

export const DRAFT_VERSION = 1;
export const DRAFT_KEY_PREFIX = 'bublex.noteDraft.';
/** Drafts older than this are dropped. */
export const DRAFT_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** A single draft above this size (characters) is not stored; the editor then relies on saving. */
export const DRAFT_MAX_CHARS = 2_000_000;
/** How often a dirty editor is mirrored. */
export const DRAFT_INTERVAL_MS = 2000;

/** The fields the editor holds for a note. Same shape as the editor's "unsaved changes" snapshot. */
export interface DraftFields {
  title: string;
  content: string;
  dueDate: string;
  meetingType: string;
  locationCity: string;
  locationAddress: string;
  selectedPersons: number[];
  selectedCustomers: number[];
  selectedTags: string[];
}

export interface NoteDraft {
  v: typeof DRAFT_VERSION;
  key: string;
  /** Epoch milliseconds when the draft was written. */
  savedAt: number;
  /** `updated_at` of the saved note the draft was started from (null: a note that was never saved). */
  baseUpdatedAt: string | null;
  fields: DraftFields;
}

export interface DraftKeyInput {
  accountId: number;
  noteId?: number | null;
  duplicateFromId?: number | null;
}

/** One draft per existing note; one per account for a new note; one per source for a duplicate. */
export function draftKey({ accountId, noteId, duplicateFromId }: DraftKeyInput): string {
  if (noteId) return `${DRAFT_KEY_PREFIX}note.${noteId}`;
  if (duplicateFromId) return `${DRAFT_KEY_PREFIX}dup.${duplicateFromId}`;
  return `${DRAFT_KEY_PREFIX}new.${accountId}`;
}

const sortedNumbers = (values: number[]) => [...values].sort((a, b) => a - b);
const sortedStrings = (values: string[]) => [...values].sort();

/** Trailing blanks and line-ending differences are not edits (the rich-text editor may normalise them). */
export function normalizeContent(text: string): string {
  return (text ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\s+$/, '');
}

/** Canonical form of the fields for comparing: order of people/tags and trailing blanks do not matter. */
export function normalizeFields(fields: DraftFields): DraftFields {
  return {
    title: (fields.title ?? '').trim(),
    content: normalizeContent(fields.content),
    dueDate: fields.dueDate ?? '',
    meetingType: fields.meetingType ?? '',
    locationCity: fields.locationCity ?? '',
    locationAddress: fields.locationAddress ?? '',
    selectedPersons: sortedNumbers(fields.selectedPersons ?? []),
    selectedCustomers: sortedNumbers(fields.selectedCustomers ?? []),
    selectedTags: sortedStrings(fields.selectedTags ?? []),
  };
}

export function fieldsEqual(a: DraftFields, b: DraftFields): boolean {
  return JSON.stringify(normalizeFields(a)) === JSON.stringify(normalizeFields(b));
}

/** True when there is something worth keeping in a draft of a note that was never saved. */
export function hasMeaningfulText(fields: DraftFields): boolean {
  return fields.title.trim() !== '' || normalizeContent(fields.content) !== '';
}

export function makeDraft(
  key: string,
  fields: DraftFields,
  baseUpdatedAt: string | null,
  now: number = Date.now(),
): NoteDraft {
  return { v: DRAFT_VERSION, key, savedAt: now, baseUpdatedAt, fields };
}

export function serializeDraft(draft: NoteDraft): string {
  return JSON.stringify(draft);
}

export function isExpired(draft: NoteDraft, now: number = Date.now()): boolean {
  return now - draft.savedAt > DRAFT_TTL_MS;
}

const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(v => typeof v === 'string');
const isNumberArray = (value: unknown): value is number[] => Array.isArray(value) && value.every(v => typeof v === 'number');

/** Reads a stored draft; null for missing, damaged, foreign-version or expired data. */
export function parseDraft(raw: string | null | undefined, now: number = Date.now()): NoteDraft | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const f = d.fields as Record<string, unknown> | undefined;
  if (d.v !== DRAFT_VERSION || typeof d.key !== 'string' || typeof d.savedAt !== 'number' || !f || typeof f !== 'object') return null;
  if (d.baseUpdatedAt !== null && typeof d.baseUpdatedAt !== 'string') return null;
  if (
    typeof f.title !== 'string' || typeof f.content !== 'string' || typeof f.dueDate !== 'string' ||
    typeof f.meetingType !== 'string' || typeof f.locationCity !== 'string' || typeof f.locationAddress !== 'string' ||
    !isNumberArray(f.selectedPersons) || !isNumberArray(f.selectedCustomers) || !isStringArray(f.selectedTags)
  ) return null;
  const draft = data as NoteDraft;
  return isExpired(draft, now) ? null : draft;
}

/** Server timestamps arrive without a zone (UTC); returns epoch ms, or null if unreadable. */
export function parseServerTime(value: string | null | undefined): number | null {
  if (!value) return null;
  const normalized = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value) ? value : `${value}Z`;
  const time = Date.parse(normalized);
  return Number.isNaN(time) ? null : time;
}

export type DraftOffer =
  | { kind: 'none'; reason: 'no-draft' | 'expired' | 'same-as-saved' | 'empty' }
  | { kind: 'restore' }
  | { kind: 'conflict'; serverUpdatedAt: string };

export interface ServerSide {
  /** Saved fields of the note; for a new note the empty form. */
  fields: DraftFields;
  /** `updated_at` of the saved note; null for a new note. */
  updatedAt: string | null;
  isNewNote: boolean;
}

/**
 * What to offer the user when the editor opens.
 *  - same text as the saved note, or an empty draft of a new note: nothing (the draft is useless)
 *  - the saved note is newer than the draft's starting point: `conflict`, restoring would replace
 *    newer saved work, so the banner says so and lets the user pick
 *  - otherwise `restore`
 */
export function classifyDraft(draft: NoteDraft | null, server: ServerSide, now: number = Date.now()): DraftOffer {
  if (!draft) return { kind: 'none', reason: 'no-draft' };
  if (isExpired(draft, now)) return { kind: 'none', reason: 'expired' };
  if (server.isNewNote && !hasMeaningfulText(draft.fields)) return { kind: 'none', reason: 'empty' };
  if (fieldsEqual(draft.fields, server.fields)) return { kind: 'none', reason: 'same-as-saved' };
  const serverTime = parseServerTime(server.updatedAt);
  const baseTime = parseServerTime(draft.baseUpdatedAt);
  if (serverTime !== null && baseTime !== null && serverTime > baseTime) {
    return { kind: 'conflict', serverUpdatedAt: server.updatedAt as string };
  }
  return { kind: 'restore' };
}

/** Short label for banners, e.g. `today 14:32` or `3 Oct 14:32`. */
export function describeDraftTime(savedAt: number, now: number = Date.now()): string {
  const d = new Date(savedAt);
  const n = new Date(now);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  if (sameDay) return `today ${hh}:${mm}`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]} ${hh}:${mm}`;
}

// ---------------------------------------------------------------------------------------------
// Store

/** The part of `Storage` the drafts need (also lets tests pass a fake). */
export interface DraftStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type WriteResult = 'ok' | 'too-large' | 'unavailable' | 'full';

/** Browser storage, or null when it is blocked (private window, disabled site data). */
export function browserStorage(): DraftStorage | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

interface StoredEntry {
  key: string;
  savedAt: number;
}

/** Keys of all drafts in storage (damaged ones get savedAt 0 so they are evicted first). */
export function listDrafts(storage: DraftStorage | null, now: number = Date.now()): StoredEntry[] {
  if (!storage) return [];
  const entries: StoredEntry[] = [];
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key || !key.startsWith(DRAFT_KEY_PREFIX)) continue;
      const draft = parseDraft(storage.getItem(key), now);
      entries.push({ key, savedAt: draft ? draft.savedAt : 0 });
    }
  } catch {
    return entries;
  }
  return entries;
}

/** Removes expired and damaged drafts; returns how many were removed. */
export function purgeExpiredDrafts(storage: DraftStorage | null, now: number = Date.now()): number {
  let removed = 0;
  for (const entry of listDrafts(storage, now)) {
    if (entry.savedAt === 0) {
      try { storage!.removeItem(entry.key); removed++; } catch { /* ignore */ }
    }
  }
  return removed;
}

export function readDraft(storage: DraftStorage | null, key: string, now: number = Date.now()): NoteDraft | null {
  if (!storage) return null;
  try {
    const draft = parseDraft(storage.getItem(key), now);
    if (!draft) {
      // expired or damaged data under our key: tidy up
      if (storage.getItem(key) !== null) storage.removeItem(key);
      return null;
    }
    return draft;
  } catch {
    return null;
  }
}

export function removeDraft(storage: DraftStorage | null, key: string): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
  } catch {
    /* ignore: nothing to recover from */
  }
}

/**
 * Stores a draft. When the browser is full, expired drafts and then the oldest drafts of other
 * notes are removed one by one and the write is retried; the editor never throws because of this.
 */
export function writeDraft(storage: DraftStorage | null, draft: NoteDraft, now: number = Date.now()): WriteResult {
  if (!storage) return 'unavailable';
  const raw = serializeDraft(draft);
  if (raw.length > DRAFT_MAX_CHARS) return 'too-large';
  try {
    storage.setItem(draft.key, raw);
    return 'ok';
  } catch {
    // quota exceeded or blocked: free space and retry
  }
  purgeExpiredDrafts(storage, now);
  const others = listDrafts(storage, now)
    .filter(entry => entry.key !== draft.key)
    .sort((a, b) => a.savedAt - b.savedAt);
  for (let attempt = 0; attempt <= others.length; attempt++) {
    try {
      storage.setItem(draft.key, raw);
      return 'ok';
    } catch {
      const victim = others[attempt];
      if (!victim) break;
      removeDraft(storage, victim.key);
    }
  }
  return 'full';
}
