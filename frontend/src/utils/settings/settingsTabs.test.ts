import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  REQUEST_TTL_MS,
  SETTINGS_TAB_EVENT,
  clearPendingTabs,
  nextTabIndex,
  peekPendingTab,
  pickTab,
  readTabParam,
  requestSettingsTab,
  takePendingTab,
  withTabParam,
} from './settingsTabs';

afterEach(() => clearPendingTabs());

describe('the tab in the URL', () => {
  it('reads ?tab= or another parameter', () => {
    expect(readTabParam('?section=admin&tab=migrations')).toBe('migrations');
    expect(readTabParam('?section=admin&tab=features&area=goals', 'area')).toBe('goals');
    expect(readTabParam('?section=admin')).toBeNull();
    expect(readTabParam('?tab=%20')).toBeNull();
  });
  it('sets and removes the parameter, keeping the others and the hash', () => {
    const href = 'http://localhost:5173/settings?section=admin&anchor=features#x';
    expect(withTabParam(href, 'tab', 'features')).toBe('http://localhost:5173/settings?section=admin&anchor=features&tab=features#x');
    expect(withTabParam(withTabParam(href, 'tab', 'features'), 'tab', null)).toBe(href);
    expect(withTabParam('http://h/settings?tab=status', 'tab', 'migrations')).toBe('http://h/settings?tab=migrations');
  });
  it('uses only a tab the bar has, else the default, else the first', () => {
    const tabs = ['status', 'features', 'migrations'];
    expect(pickTab(tabs, 'migrations', 'status')).toBe('migrations');
    expect(pickTab(tabs, 'models', 'status')).toBe('status'); // a stale ?tab= of another section
    expect(pickTab(tabs, null, 'nope')).toBe('status');
    expect(pickTab([], 'x')).toBe('');
  });
});

describe('keyboard', () => {
  it('arrows wrap, Home and End jump, other keys do nothing', () => {
    expect(nextTabIndex('ArrowRight', 0, 3)).toBe(1);
    expect(nextTabIndex('ArrowRight', 2, 3)).toBe(0);
    expect(nextTabIndex('ArrowLeft', 0, 3)).toBe(2);
    expect(nextTabIndex('ArrowDown', 1, 3)).toBe(2);
    expect(nextTabIndex('ArrowUp', 1, 3)).toBe(0);
    expect(nextTabIndex('Home', 2, 3)).toBe(0);
    expect(nextTabIndex('End', 0, 3)).toBe(2);
    expect(nextTabIndex('Enter', 0, 3)).toBeNull();
    expect(nextTabIndex('ArrowRight', 0, 0)).toBeNull();
  });
});

describe('requests from "Find a setting"', () => {
  it('tells a mounted bar at once and keeps the request for a bar that is still loading', () => {
    const seen = vi.fn();
    const on = (e: Event) => seen((e as CustomEvent).detail);
    window.addEventListener(SETTINGS_TAB_EVENT, on);
    requestSettingsTab('admin', 'migrations', 1000);
    window.removeEventListener(SETTINGS_TAB_EVENT, on);
    expect(seen).toHaveBeenCalledWith({ scope: 'admin', tab: 'migrations' });
    expect(takePendingTab('other', 1100)).toBeNull();
    expect(peekPendingTab('admin', 1100)).toBe('migrations');
    expect(takePendingTab('admin', 1100)).toBe('migrations');
    expect(takePendingTab('admin', 1200)).toBeNull(); // taken once
  });
  it('forgets an old request', () => {
    requestSettingsTab('admin', 'features', 0);
    expect(takePendingTab('admin', REQUEST_TTL_MS + 1)).toBeNull();
  });
});
