/**
 * Personal accounts: a private space
 * ==================================
 *
 * A personal account (`is_personal`) works like any other account, but views that read ACROSS
 * accounts leave it out unless "Include private" is switched on for that page (kept per page in
 * sessionStorage, see `useIncludePrivate`). "Hide personal accounts" (Filters menu, saved in the
 * user preferences) removes personal accounts from every list.
 *
 * This module holds the pure helpers and a tiny store (what personal accounts exist, is hiding on).
 */
import { useSyncExternalStore } from 'react';

export interface PersonalLike {
  id?: number;
  name?: string | null;
  is_personal?: boolean | null;
}

export const isPersonalAccount = (a: PersonalLike | null | undefined): boolean => !!a?.is_personal;

/** Split a list into business and personal accounts (order kept). */
export function splitPersonal<T extends PersonalLike>(accounts: T[]): { business: T[]; personal: T[] } {
  const business: T[] = [];
  const personal: T[] = [];
  for (const a of accounts) (isPersonalAccount(a) ? personal : business).push(a);
  return { business, personal };
}

/** Request params for a cross-account call: `include_private=true` only when switched on. */
export const includePrivateParams = (on: boolean | undefined): { include_private?: true } =>
  on ? { include_private: true } : {};

/** Drop personal accounts from a list while "Hide personal accounts" is on. */
export function withoutPersonalWhen<T extends PersonalLike>(accounts: T[], hide: boolean): T[] {
  return hide ? accounts.filter((a) => !isPersonalAccount(a)) : accounts;
}

export const INCLUDE_PRIVATE_PREFIX = 'includePrivate:';
export const includePrivateStorageKey = (pageKey: string) => `${INCLUDE_PRIVATE_PREFIX}${pageKey}`;

export function readIncludePrivate(pageKey: string, storage: Pick<Storage, 'getItem'> | undefined = safeSession()): boolean {
  try {
    return storage?.getItem(includePrivateStorageKey(pageKey)) === '1';
  } catch {
    return false;
  }
}

export function writeIncludePrivate(pageKey: string, on: boolean, storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined = safeSession()) {
  try {
    if (on) storage?.setItem(includePrivateStorageKey(pageKey), '1');
    else storage?.removeItem(includePrivateStorageKey(pageKey));
  } catch {
    /* storage unavailable: the choice just is not remembered */
  }
}

function safeSession(): Storage | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

/** A row the server marked `is_personal` (Today, bell) is shown masked until the user unhides it. */
export interface MaskableRow {
  key: string;
  is_personal?: boolean | null;
}
export const isMaskedRow = (row: MaskableRow, unhidden: ReadonlySet<string>): boolean =>
  !!row.is_personal && !unhidden.has(row.key);

export const PRIVATE_ACTIVITY_TITLE = 'Private activity';

/** Confirmation text when a note moves between a personal and a business account (null = no confirmation needed). */
export function moveConfirmation(fromPersonal: boolean, toPersonal: boolean): { title: string; message: string; confirm: string } | null {
  if (fromPersonal === toPersonal) return null;
  return toPersonal
    ? {
        title: 'Move note into a private account?',
        message: 'This note becomes private: it is left out of AI answers, search and reports across accounts unless "Include private" is on.',
        confirm: 'Make private',
      }
    : {
        title: 'Move note out of a private account?',
        message: 'This note becomes visible to AI and reports: it will be part of cross-account search, answers and reports.',
        confirm: 'Make visible',
      };
}

/** Sections that stay hidden on a personal account page while they are empty. */
export const PERSONAL_HIDE_WHEN_EMPTY = ['team', 'customers', 'opportunities', 'links', 'linkedin'] as const;
export const hideEmptySectionOnPersonal = (
  isPersonal: boolean,
  section: (typeof PERSONAL_HIDE_WHEN_EMPTY)[number],
  count: number,
): boolean => isPersonal && count === 0 && PERSONAL_HIDE_WHEN_EMPTY.includes(section);

// ---- store -----------------------------------------------------------------------------------

interface PersonalState {
  /** Personal accounts seen in a full (not filtered) account list. */
  personal: Map<number, string>;
  loaded: boolean;
  hide: boolean;
}

const HIDE_KEY = 'hidePersonalAccounts';
function readHide(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(HIDE_KEY) === '1';
  } catch {
    return false;
  }
}

let state: PersonalState = { personal: new Map(), loaded: false, hide: readHide() };
const listeners = new Set<() => void>();
function set(next: Partial<PersonalState>) {
  state = { ...state, ...next };
  listeners.forEach((l) => l());
}
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Called by the accounts API on every full load (not when the server already excluded personal ones). */
export function rememberPersonalAccounts(accounts: PersonalLike[]) {
  const map = new Map<number, string>();
  for (const a of accounts) if (isPersonalAccount(a) && a.id != null) map.set(a.id, a.name ?? '');
  const same = state.loaded && map.size === state.personal.size && [...map].every(([id, n]) => state.personal.get(id) === n);
  if (!same) set({ personal: map, loaded: true });
}

/** Called by the user-preferences API on every load and save. */
export function setHidePersonalAccounts(on: boolean) {
  on = !!on;
  if (on === state.hide) return;
  try {
    if (on) localStorage.setItem(HIDE_KEY, '1');
    else localStorage.removeItem(HIDE_KEY);
  } catch {
    /* ignore */
  }
  set({ hide: on });
}

export const isHidePersonalOn = () => state.hide;
export const useHidePersonalAccounts = (): boolean => useSyncExternalStore(subscribe, () => state.hide, () => state.hide);
export const useHasPersonalAccounts = (): boolean =>
  useSyncExternalStore(subscribe, () => state.personal.size > 0, () => state.personal.size > 0);
export const arePersonalAccountsLoaded = () => state.loaded;
export const personalAccountIds = (): number[] => [...state.personal.keys()];
export const isKnownPersonalId = (id: number | null | undefined) => id != null && state.personal.has(id);

// ---- unhidden private rows (Today, bell): session only, never saved ------------------------

let unhidden: ReadonlySet<string> = new Set();
const unhideListeners = new Set<() => void>();
const subscribeUnhide = (l: () => void) => {
  unhideListeners.add(l);
  return () => unhideListeners.delete(l);
};
/** Show or mask one private row again (until the page is reloaded). */
export function toggleUnhidden(key: string) {
  const next = new Set(unhidden);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  unhidden = next;
  unhideListeners.forEach((l) => l());
}
export const useUnhiddenRows = (): ReadonlySet<string> =>
  useSyncExternalStore(subscribeUnhide, () => unhidden, () => unhidden);

/** The feed without rows of personal accounts (used while "Hide personal accounts" is on). */
export function dropPersonalRows<F extends { notifications: Array<{ is_personal?: boolean | null; state?: string; kind?: string; severity?: string }>; counts: any; total: number }>(feed: F): F {
  const gone = feed.notifications.filter((n) => n.is_personal);
  if (gone.length === 0) return feed;
  const counts = { ...feed.counts, by_kind: { ...(feed.counts?.by_kind ?? {}) } };
  for (const n of gone) {
    if (n.state && n.state !== 'active') {
      if (typeof counts[n.state] === 'number') counts[n.state] = Math.max(0, counts[n.state] - 1);
      continue;
    }
    counts.active = Math.max(0, (counts.active ?? 0) - 1);
    if (n.severity === 'error' || n.severity === 'warning') counts.attention = Math.max(0, (counts.attention ?? 0) - 1);
    if (n.kind && typeof counts.by_kind[n.kind] === 'number') counts.by_kind[n.kind] = Math.max(0, counts.by_kind[n.kind] - 1);
  }
  return { ...feed, notifications: feed.notifications.filter((n) => !n.is_personal), counts, total: Math.max(0, feed.total - gone.length) };
}

export const PERSONAL_GROUP = 'Personal';

/** Sidebar group key of an account: its region, or "Personal" for a personal account. */
export const sidebarGroupKey = (a: PersonalLike, region: string): string => (isPersonalAccount(a) ? PERSONAL_GROUP : region);

/** Move the "Personal" group to the bottom, whatever the cluster sort did. */
export function personalGroupLast<T>(groups: Array<[string, T]>): Array<[string, T]> {
  const personal = groups.filter(([k]) => k === PERSONAL_GROUP);
  return personal.length === 0 ? groups : [...groups.filter(([k]) => k !== PERSONAL_GROUP), ...personal];
}
