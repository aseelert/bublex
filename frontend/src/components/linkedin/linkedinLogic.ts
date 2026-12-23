/**
 * Pure helpers of the Bubble LinkedIn outreach pages: contact filters, character
 * counting, per-account statistics for the landing page and the choices
 * (prompt, templates, language …) that are remembered per browser.
 */
import type { LinkedInContact, LinkedInContactStatus, LinkedInFollowUp, LinkedInOutreach } from '../../services/api/linkedin.api';
import { appStorage } from '../../utils/storage';

/** LinkedIn caps connection-request notes at 300 characters. */
export const CONNECTION_NOTE_LIMIT = 300;
export const LS_PREFS = 'linkedinOutreachPrefs';
export const LS_LAST_CONTACT = 'linkedinLastContact';

// ---------- dates ----------

/** Backend timestamps are naive UTC; parse them as such. */
export function parseStamp(value?: string | null): Date | null {
  if (!value) return null;
  const hasTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value);
  const dt = new Date(hasTz ? value : `${value.replace(' ', 'T')}Z`);
  return isNaN(dt.getTime()) ? null : dt;
}

export function fmtDate(value?: string | null): string {
  const dt = parseStamp(value);
  if (!dt) return value ?? '';
  return dt.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
}

export function normalizeUrl(url: string): string {
  const u = url.trim();
  if (!u) return '';
  return /^https?:\/\//i.test(u) ? u : `https://${u}`;
}

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('');
}

// ---------- contacts ----------

export type ContactFilter = 'all' | 'due' | 'todo' | 'sent' | 'replied';
export const CONTACT_FILTERS: Array<{ id: ContactFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'due', label: 'Your turn' },
  { id: 'todo', label: 'To contact' },
  { id: 'sent', label: 'Sent' },
  { id: 'replied', label: 'Replied' },
];

/** To contact = nothing sent yet; Replied = responded; Sent = everything in between (sent, accepted, ghosted). */
export function contactBucket(status: LinkedInContactStatus | null | undefined): Exclude<ContactFilter, 'all' | 'due'> {
  if (!status) return 'todo';
  return status === 'responded' ? 'replied' : 'sent';
}

export function filterContacts(contacts: LinkedInContact[], opts: { query?: string; filter?: ContactFilter }): LinkedInContact[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const filter = opts.filter ?? 'all';
  return contacts.filter(c => {
    if (filter === 'due' ? !c.follow_up : filter !== 'all' && contactBucket(c.status) !== filter) return false;
    if (!q) return true;
    return `${c.name} ${c.title ?? ''}`.toLowerCase().includes(q);
  });
}

export function countByFilter(contacts: LinkedInContact[]): Record<ContactFilter, number> {
  const out: Record<ContactFilter, number> = { all: contacts.length, due: contacts.filter(c => c.follow_up).length, todo: 0, sent: 0, replied: 0 };
  for (const c of contacts) out[contactBucket(c.status)] += 1;
  return out;
}

// ---------- your turn ----------

const REASON_ORDER: LinkedInFollowUp['reason'][] = ['reply', 'first_message', 'nudge'];

/** Contacts it is the user's turn to write to: replies first, then new connections, then unanswered; longest waiting first. */
export function dueContacts(contacts: LinkedInContact[]): Array<LinkedInContact & { follow_up: LinkedInFollowUp }> {
  return contacts
    .filter((c): c is LinkedInContact & { follow_up: LinkedInFollowUp } => !!c.follow_up)
    .sort((a, b) => REASON_ORDER.indexOf(a.follow_up.reason) - REASON_ORDER.indexOf(b.follow_up.reason)
      || b.follow_up.days - a.follow_up.days || a.name.localeCompare(b.name));
}

const ago = (days: number) => (days < 1 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`);

export function followUpText({ reason, days }: LinkedInFollowUp): string {
  if (reason === 'reply') return `Replied ${ago(days)}, answer now`;
  if (reason === 'first_message') return `Accepted ${ago(days)}, no message yet`;
  return `No answer for ${days} days`;
}

// ---------- additional instructions ----------

/** Adds a line to the instructions, or takes it out again when it is already there. */
export function toggleLine(text: string, line: string): string {
  const lines = text.split('\n');
  return lines.includes(line)
    ? lines.filter(l => l !== line).join('\n')
    : [text.trimEnd(), line].filter(Boolean).join('\n');
}

// ---------- characters ----------

export interface CharInfo {
  count: number;
  limit: number | null;
  over: boolean;
  remaining: number | null;
  /** 0..1 share of the limit used (1 when over); 0 without a limit. */
  ratio: number;
}

export function charInfo(text: string, limit: number | null): CharInfo {
  const count = text.length;
  if (limit == null) return { count, limit: null, over: false, remaining: null, ratio: 0 };
  return { count, limit, over: count > limit, remaining: limit - count, ratio: Math.min(1, count / limit) };
}

/** Prompts for connection requests are recognised by their id or name. */
export function isConnectionPromptName(id: string, name: string): boolean {
  return /connection|vernetz|kontaktanfrage|300/i.test(`${id} ${name}`);
}

export function isFollowUpPromptName(id: string, name: string): boolean {
  return /follow|nachfass/i.test(`${id} ${name}`);
}

// ---------- history ----------

/** Newest first; `contactId` null = every contact. */
export function historyFor(outreaches: LinkedInOutreach[], contactId: number | null): LinkedInOutreach[] {
  const stamp = (o: LinkedInOutreach) => parseStamp(o.created_at)?.getTime() ?? 0;
  return outreaches
    .filter(o => contactId == null || o.contact_id === contactId)
    .sort((a, b) => stamp(b) - stamp(a) || b.id - a.id);
}

// ---------- landing: per-account stats ----------

export interface AccountStats {
  contacts: number;
  sent: number;
  replied: number;
  /** ISO-ish timestamp of the latest outreach, or null. */
  lastOutreach: string | null;
}

export function computeAccountStats(
  accountId: number,
  contacts: Array<Pick<LinkedInContact, 'account_id' | 'status'>>,
  outreaches: Array<Pick<LinkedInOutreach, 'account_id' | 'created_at'>>,
): AccountStats {
  const mine = contacts.filter(c => c.account_id === accountId);
  let last: string | null = null;
  let lastMs = -1;
  for (const o of outreaches) {
    if (o.account_id !== accountId) continue;
    const ms = parseStamp(o.created_at)?.getTime();
    if (ms != null && ms > lastMs) { lastMs = ms; last = o.created_at ?? null; }
  }
  return {
    contacts: mine.length,
    sent: mine.filter(c => !!c.status).length,
    replied: mine.filter(c => c.status === 'responded').length,
    lastOutreach: last,
  };
}

export type AccountSort = 'recent' | 'contacts' | 'notstarted';
export const ACCOUNT_SORTS: Array<{ id: AccountSort; label: string }> = [
  { id: 'recent', label: 'Most recent' },
  { id: 'contacts', label: 'Most contacts' },
  { id: 'notstarted', label: 'Not started' },
];

export function sortAccounts<T extends { name: string; stats: AccountStats }>(items: T[], sort: AccountSort): T[] {
  const stamp = (s: AccountStats) => parseStamp(s.lastOutreach)?.getTime() ?? 0;
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  return [...items].sort((a, b) => {
    if (sort === 'recent') return stamp(b.stats) - stamp(a.stats) || byName(a, b);
    if (sort === 'contacts') return b.stats.contacts - a.stats.contacts || byName(a, b);
    // not started: accounts without any sent message first (those with contacts waiting on top)
    const na = a.stats.sent === 0 ? 0 : 1;
    const nb = b.stats.sent === 0 ? 0 : 1;
    return na - nb || (na === 0 ? b.stats.contacts - a.stats.contacts : 0) || byName(a, b);
  });
}

// ---------- remembered choices ----------

export interface Prefs {
  promptId?: string;
  templateIds?: string[];
  productIds?: string[];
  includeDetails?: boolean;
  language?: 'de' | 'en';
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

export function loadPrefs(storage: StorageLike = appStorage): Prefs {
  try {
    const raw = JSON.parse(storage.getItem(LS_PREFS) || '{}');
    if (!raw || typeof raw !== 'object') return {};
    const out: Prefs = {};
    if (typeof raw.promptId === 'string') out.promptId = raw.promptId;
    if (Array.isArray(raw.templateIds)) out.templateIds = raw.templateIds.filter((x: unknown) => typeof x === 'string');
    if (Array.isArray(raw.productIds)) out.productIds = raw.productIds.filter((x: unknown) => typeof x === 'string');
    if (typeof raw.includeDetails === 'boolean') out.includeDetails = raw.includeDetails;
    if (raw.language === 'de' || raw.language === 'en') out.language = raw.language;
    return out;
  } catch {
    return {};
  }
}

export function savePrefs(prefs: Prefs, storage: StorageLike = appStorage): void {
  try { storage.setItem(LS_PREFS, JSON.stringify(prefs)); } catch { /* storage unavailable */ }
}

/** Drop remembered ids that no longer exist in Settings; fall back to the first prompt. */
export function reconcilePrefs(
  prefs: Prefs,
  available: { promptIds: string[]; templateIds: string[]; productIds: string[] },
): { promptId: string; templateIds: string[]; productIds: string[] } {
  return {
    promptId: prefs.promptId && available.promptIds.includes(prefs.promptId) ? prefs.promptId : available.promptIds[0] ?? '',
    templateIds: (prefs.templateIds ?? []).filter(id => available.templateIds.includes(id)),
    productIds: (prefs.productIds ?? []).filter(id => available.productIds.includes(id)),
  };
}

export function loadLastContact(accountId: number, storage: StorageLike = appStorage): number | null {
  try {
    const raw = JSON.parse(storage.getItem(LS_LAST_CONTACT) || '{}');
    const v = raw?.[String(accountId)];
    return typeof v === 'number' ? v : null;
  } catch {
    return null;
  }
}

export function saveLastContact(accountId: number, contactId: number | null, storage: StorageLike = appStorage): void {
  try {
    const raw = JSON.parse(storage.getItem(LS_LAST_CONTACT) || '{}') ?? {};
    if (contactId == null) delete raw[String(accountId)]; else raw[String(accountId)] = contactId;
    storage.setItem(LS_LAST_CONTACT, JSON.stringify(raw));
  } catch { /* storage unavailable */ }
}

// ----- landing filters: team member, with / without LinkedIn activity -----

export type AccountShow = 'all' | 'active' | 'empty';

export const ACCOUNT_SHOWS: Array<{ id: AccountShow; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'With contacts' },
  { id: 'empty', label: 'Empty' },
];

/**
 * Keep the accounts on which `personId` is in the team (null = everyone), and those with LinkedIn contacts or
 * messages ('active') or without any ('empty').
 */
export function filterAccounts<T extends { stats: AccountStats; personIds: number[] }>(
  items: T[],
  personId: number | null,
  show: AccountShow,
): T[] {
  return items.filter(item => {
    if (personId != null && !item.personIds.includes(personId)) return false;
    const hasValue = item.stats.contacts > 0 || item.stats.lastOutreach != null;
    if (show === 'active') return hasValue;
    if (show === 'empty') return !hasValue;
    return true;
  });
}

/** Everyone who is in the team of at least one account, by name. */
export function teamPeople(accounts: Array<{ assigned_persons?: Array<{ id: number; name: string }> }>): Array<{ id: number; name: string }> {
  const byId = new Map<number, string>();
  for (const a of accounts) for (const p of a.assigned_persons ?? []) byId.set(p.id, p.name);
  return [...byId.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
}
