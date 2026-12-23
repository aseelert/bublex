/**
 * SettingsTabs: one tab bar for long Settings sections (Bubble style, like the `bz-seg` tablists).
 * ===============================================================================================
 *
 *   const [tab, setTab] = useSettingsTab({ scope: 'admin', tabs: ADMIN_TAB_IDS, defaultTab: 'status' });
 *   <SettingsTabs label="Admin" idPrefix="admin" tabs={[{ id: 'status', label: 'Status' }, ...]} active={tab} onChange={setTab} />
 *   <SettingsTabPanel idPrefix="admin" active={tab}>...</SettingsTabPanel>
 *
 * - Each tab may carry a count (`count`, a small chip; `tone: 'warn'` colours it) and a tooltip (`title`).
 * - Keyboard: the active tab is the one Tab stop; arrows, Home and End move between tabs and select them.
 * - URL: `useSettingsTab` keeps the active tab in `?tab=` (or `param`), so reloads and links keep it, and
 *   it follows `requestSettingsTab(scope, tab)` from "Find a setting" (`settingsSearch.ts`, card → tab map).
 * Pure logic (URL, keys, requests) is in `utils/settings/settingsTabs.ts`.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  SETTINGS_TAB_EVENT,
  TAB_PARAM,
  nextTabIndex,
  pickTab,
  readTabParam,
  peekPendingTab,
  takePendingTab,
  withTabParam,
  type SettingsTabRequest,
} from '../../utils/settings/settingsTabs';
import { hasUnsavedInTab, mayLeave } from '../../hooks/useUnsavedInput';

export interface SettingsTabItem {
  id: string;
  label: ReactNode;
  /** A small chip after the label, for example "3 of 7" or a number. */
  count?: ReactNode;
  /** 'warn' colours the count chip (something needs a look). */
  tone?: 'warn';
  /** Tooltip of the tab. */
  title?: string;
}

export interface SettingsTabsProps {
  tabs: SettingsTabItem[];
  active: string;
  onChange: (id: string) => void;
  /** aria-label of the tablist. */
  label: string;
  /** Prefix of the element ids: tab `${idPrefix}-tab-${id}`, panel `${idPrefix}-panel`. */
  idPrefix: string;
  className?: string;
  /** Shown faint while something else (a search over all tabs) decides what is listed. */
  dimmed?: boolean;
}

export function SettingsTabs({ tabs, active, onChange, label, idPrefix, className = '', dimmed = false }: SettingsTabsProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = nextTabIndex(e.key, index, tabs.length);
    if (next === null) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} className={`bz-seg bx-stabs ${dimmed ? 'is-dimmed' : ''} ${className}`.trim()} data-testid={`${idPrefix}-tabs`}>
      {tabs.map((t, i) => {
        const selected = t.id === active;
        return (
          <button
            key={t.id}
            ref={(el) => { refs.current[i] = el; }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${t.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel`}
            tabIndex={selected ? 0 : -1}
            title={t.title}
            className={selected ? 'on' : ''}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            <span className="bx-stabs-l">{t.label}</span>
            {t.count !== undefined && t.count !== null && t.count !== '' && (
              <span className={`bx-stabs-n ${t.tone === 'warn' ? 'is-warn' : ''}`}>{t.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** The panel of a tab bar (role tabpanel, labelled by the active tab). */
export function SettingsTabPanel({ idPrefix, active, className, children }: { idPrefix: string; active: string; className?: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-panel`} aria-labelledby={`${idPrefix}-tab-${active}`} className={className}>
      {children}
    </div>
  );
}

export interface UseSettingsTabOptions {
  /** Who asks for this bar in `requestSettingsTab`: the section id, or section id plus a name for a bar inside a tab. */
  scope: string;
  /** The tab ids of the bar. */
  tabs: readonly string[];
  /** The tab shown when the URL names none (or an unknown one). */
  defaultTab: string;
  /** Query parameter that keeps the tab (default `tab`). Give a bar inside a tab its own name. */
  param?: string;
}

const onSettingsPage = () => typeof window !== 'undefined' && window.location.pathname.startsWith('/settings');

/** The active tab of a bar, kept in the URL and switched by "Find a setting" requests. */
export function useSettingsTab({ scope, tabs, defaultTab, param = TAB_PARAM }: UseSettingsTabOptions): [string, (id: string) => void] {
  const tabsKey = tabs.join('|');
  const [active, setActive] = useState<string>(() => {
    const requested = peekPendingTab(scope); // taken in the effect below (StrictMode calls this twice)
    const fromUrl = typeof window !== 'undefined' ? readTabParam(window.location.search, param) : null;
    return pickTab(tabs, requested ?? fromUrl, defaultTab);
  });

  // The active tab in the URL; the bar's parameter leaves the URL with the bar (another section, another tab).
  useEffect(() => {
    if (!onSettingsPage()) return;
    const href = withTabParam(window.location.href, param, active);
    if (href !== window.location.href) window.history.replaceState(window.history.state, '', href);
    return () => {
      if (!onSettingsPage() || readTabParam(window.location.search, param) !== active) return;
      window.history.replaceState(window.history.state, '', withTabParam(window.location.href, param, null));
    };
  }, [active, param]);

  const current = useRef(active);
  current.current = active;
  const select = useCallback((id: string) => {
    if (id === current.current || !tabsKey.split('|').includes(id)) return;
    if (!hasUnsavedInTab()) setActive(id);
    else void mayLeave().then((leave) => { if (leave) setActive(id); });
  }, [tabsKey]);

  // "Find a setting" and links: a request for this bar, now or while it was loading
  useEffect(() => {
    const list = tabsKey.split('|');
    const late = takePendingTab(scope);
    if (late && list.includes(late)) setActive(late);
    const onRequest = (e: Event) => {
      const detail = (e as CustomEvent<SettingsTabRequest>).detail;
      if (!detail || detail.scope !== scope || !list.includes(detail.tab)) return;
      takePendingTab(scope);
      select(detail.tab);
    };
    // Settings stays loaded behind the other pages: their addresses say nothing about its tabs
    // and an address without a tab leaves the open one alone. Another tab asks first when there is unsaved input.
    const onPop = () => {
      const tab = onSettingsPage() ? readTabParam(window.location.search, param) : null;
      if (tab) select(tab);
    };
    window.addEventListener(SETTINGS_TAB_EVENT, onRequest);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener(SETTINGS_TAB_EVENT, onRequest);
      window.removeEventListener('popstate', onPop);
    };
  }, [scope, tabsKey, param, defaultTab, select]);

  return [active, select];
}
