/**
 * Tabs inside a Settings section: the pure part (URL, keyboard, requests from "Find a setting").
 * ============================================================================================
 * The component is `components/settings/SettingsTabs.tsx`; this file holds what it needs without React,
 * so it can be tested on its own.
 *
 * URL: the active tab of a section is kept in the query string (`?tab=` by default; a second tab bar
 * inside a tab uses its own parameter, for example `?area=` in Admin → Features), so a reload or a
 * copied link opens the same tab. The value is only used when it names a tab of that bar.
 *
 * Requests: a card that lives in a hidden tab cannot be scrolled to. `requestSettingsTab(scope, tab)`
 * asks the tab bar of `scope` (the section id, for example 'admin') to show that tab: a bar that is on
 * screen switches at once (window event), a bar that is still loading picks the request up when it
 * mounts (kept for a few seconds only, so an old request never surprises a later visit).
 */

/** The default query parameter of a section's tab bar. */
export const TAB_PARAM = 'tab';

/** The window event a mounted tab bar listens to. `detail` is a {@link SettingsTabRequest}. */
export const SETTINGS_TAB_EVENT = 'bx-settings-tab';

export interface SettingsTabRequest {
  /** Which tab bar: the section id ('admin'), or a section id plus a name for a bar inside a tab ('admin-features'). */
  scope: string;
  /** The tab to show. */
  tab: string;
}

/** The tab named in a query string, or null. */
export function readTabParam(search: string, param: string = TAB_PARAM): string | null {
  const value = new URLSearchParams(search).get(param);
  return value && value.trim() ? value.trim() : null;
}

/** The tab to show: `wanted` when it is one of `tabs`, else `fallback` (else the first tab). */
export function pickTab(tabs: readonly string[], wanted: string | null | undefined, fallback?: string): string {
  if (wanted && tabs.includes(wanted)) return wanted;
  if (fallback && tabs.includes(fallback)) return fallback;
  return tabs[0] ?? '';
}

/** `href` with the parameter set to `tab` (or removed when `tab` is null). Other parameters and the hash stay. */
export function withTabParam(href: string, param: string, tab: string | null): string {
  const url = new URL(href);
  if (tab) url.searchParams.set(param, tab);
  else url.searchParams.delete(param);
  return url.href;
}

/**
 * Keyboard in a tablist (WAI-ARIA tabs pattern): arrows move to the previous or next tab and wrap,
 * Home and End go to the first and last. Returns the new index, or null for any other key.
 */
export function nextTabIndex(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (index + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** How long a request waits for its tab bar to mount (the section may still be loading). */
export const REQUEST_TTL_MS = 5000;

const pending = new Map<string, { tab: string; at: number }>();

/** Ask the tab bar of `scope` to show `tab` (see the file comment). */
export function requestSettingsTab(scope: string, tab: string, now: number = Date.now()): void {
  pending.set(scope, { tab, at: now });
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<SettingsTabRequest>(SETTINGS_TAB_EVENT, { detail: { scope, tab } }));
  }
}

/** The waiting request for `scope`, if it is fresh, without forgetting it (safe in a state initializer). */
export function peekPendingTab(scope: string, now: number = Date.now()): string | null {
  const entry = pending.get(scope);
  if (!entry || now - entry.at > REQUEST_TTL_MS) return null;
  return entry.tab;
}

/** The waiting request for `scope`, if it is fresh, and forget it. */
export function takePendingTab(scope: string, now: number = Date.now()): string | null {
  const tab = peekPendingTab(scope, now);
  pending.delete(scope);
  return tab;
}

/** For tests: forget every waiting request. */
export function clearPendingTabs(): void {
  pending.clear();
}
