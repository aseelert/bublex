/**
 * Account masking: one switch for the whole app
 * =============================================
 *
 * "Mask account names" (Filters menu, Search, Activities, ...) is a privacy mode for screen
 * sharing: while it is on, no page may show a real account (customer) name.
 *
 * This module is the single source of truth for that switch:
 *   - `useAccountMask()`        React hook, true while masking is on (follows every toggle)
 *   - `setAccountMask(on)`      called by the user-preferences API client on every load and save,
 *                               so each existing toggle and each page that reads the preference
 *                               keeps the whole app in step without extra wiring
 *   - `maskAccountText(name)`   a short stand-in for places where blur cannot work (native
 *                               <select> options, chart labels, tooltips): the initials, the way
 *                               "General Activities" becomes "GA"
 *   - `rememberAccountNames()`  the names the global guard looks for (fed by the accounts API)
 *   - `ACCOUNT_NAME_CLASS`      put on any element that shows an account name: it is blurred by
 *                               CSS while the root element carries `mask-accounts`
 *
 * The <AccountMaskGuard> component (mounted once in App) adds the `mask-accounts` class and
 * covers every other page as a safety net: it marks each account name found in visible text
 * with a CSS highlight (no DOM change, so React is not disturbed) and masks tooltips.
 */
import { useSyncExternalStore } from 'react';

/** Class for an element that shows an account name: blurred while masking is on (see globals.css). */
export const ACCOUNT_NAME_CLASS = 'acct-name';

/** The built-in default account is not a customer: it stays readable. */
const NEVER_MASKED = new Set(['general activities']);

const STORAGE_KEY = 'accountFilters';

function readStored(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? !!JSON.parse(raw)?.maskNames : false;
  } catch {
    return false;
  }
}

let masked = typeof localStorage !== 'undefined' ? readStored() : false;
const listeners = new Set<() => void>();

function applyRootClass() {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('mask-accounts', masked);
}
applyRootClass();

/** Turn masking on or off for the whole app (does not save the preference: the caller does). */
export function setAccountMask(on: boolean) {
  on = !!on;
  if (on === masked) return;
  masked = on;
  applyRootClass();
  // Keep the stored filter snapshot in step, so a page opened later starts in the right state
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && parsed.maskNames !== on) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...parsed, maskNames: on }));
    }
  } catch {
    /* storage unavailable: the in-memory state is enough */
  }
  listeners.forEach((l) => l());
}

export function isAccountMaskOn(): boolean {
  return masked;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True while "Mask account names" is on. Re-renders the caller when it changes anywhere. */
export function useAccountMask(): boolean {
  return useSyncExternalStore(subscribe, isAccountMaskOn, isAccountMaskOn);
}

/** Initials of a name: "General Activities" -> "GA", "ACME" -> "AC" (letters and digits only). */
export function accountInitials(name: string): string {
  const words = (name || '').split(/[\s\-_/&.,]+/).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase();
  return words.slice(0, 2).map((w) => (w.match(/[\p{L}\p{N}]/u)?.[0] ?? '')).join('').toUpperCase();
}

/** The text to show for an account name: the initials while masking is on, else the name. */
export function maskAccountText(name: string | null | undefined, on: boolean = masked): string {
  if (!name) return name ?? '';
  if (!on || NEVER_MASKED.has(name.trim().toLowerCase())) return name;
  return accountInitials(name);
}

// ---- Known account names (what the global guard masks in free text) -----------------------

const knownNames = new Set<string>();
const nameListeners = new Set<() => void>();
let namesVersion = 0;

/** Record account names seen in API responses; the guard masks them in visible text. */
export function rememberAccountNames(names: Iterable<string | null | undefined>) {
  let changed = false;
  for (const n of names) {
    const name = (n ?? '').trim();
    if (name.length < 2 || NEVER_MASKED.has(name.toLowerCase()) || knownNames.has(name)) continue;
    knownNames.add(name);
    changed = true;
  }
  if (changed) {
    namesVersion += 1;
    nameListeners.forEach((l) => l());
  }
}

export function knownAccountNames(): string[] {
  return [...knownNames];
}

export function onAccountNamesChange(listener: () => void) {
  nameListeners.add(listener);
  return () => nameListeners.delete(listener);
}

export function accountNamesVersion() {
  return namesVersion;
}

/**
 * A matcher for the given names: case-insensitive, whole words only (so "SAP" does not hit
 * "sapphire"), longest names first. Null when there is nothing to look for.
 */
export function buildAccountNameRegex(names: string[]): RegExp | null {
  const parts = names
    .filter((n) => n && n.trim().length >= 2)
    .sort((a, b) => b.length - a.length)
    .map((n) => n.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'));
  if (parts.length === 0) return null;
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, 'giu');
}

/** Replace every known account name in a plain string by its initials (for tooltips and labels). */
export function maskAccountNamesInText(text: string, names: string[] = knownAccountNames(), on: boolean = masked): string {
  if (!on || !text) return text;
  const re = buildAccountNameRegex(names);
  return re ? text.replace(re, (m) => accountInitials(m)) : text;
}
