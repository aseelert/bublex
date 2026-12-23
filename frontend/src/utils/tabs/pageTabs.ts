/**
 * Remember open pages (feature flag `page_tabs`)
 * =============================================
 *
 * Pure logic: which address belongs to which remembered page, and the list operations (visit,
 * cap, find the last address for a navigation link). The React side is in
 * contexts/PageTabsContext.tsx and App.tsx (RoutedPages keeps the remembered pages mounted, hidden).
 */

export type TabIcon =
  | 'notes' | 'home' | 'today' | 'activity' | 'opportunities' | 'opportunity' | 'search' | 'report'
  | 'statistics' | 'loop' | 'wiki' | 'news' | 'settings' | 'linkedin' | 'account';

export interface TabSpec {
  /** One tab per key: a page, or one account / opportunity. */
  key: string;
  title: string;
  icon: TabIcon;
  /** Keep the page mounted while another tab is shown. The workspace restores itself from its URL instead. */
  keepAlive: boolean;
  /** Title comes from the page (account or opportunity name) and may name a customer. */
  dynamic?: boolean;
}

export interface PageTab extends TabSpec {
  /** Last address of this tab (path + search), to come back to it. */
  url: string;
  /** Order of last use (higher = more recent). */
  used: number;
}

export const MAX_TABS = 8;

const STATIC: Record<string, Omit<TabSpec, 'key'>> = {
  '/': { title: 'Notes', icon: 'notes', keepAlive: false },
  '/home': { title: 'Home', icon: 'home', keepAlive: true },
  '/today': { title: 'Today', icon: 'today', keepAlive: true },
  '/activity': { title: 'Activities', icon: 'activity', keepAlive: true },
  '/opportunities': { title: 'Opportunities', icon: 'opportunities', keepAlive: true },
  '/search': { title: 'Search', icon: 'search', keepAlive: true },
  '/manager-report': { title: 'Manager report', icon: 'report', keepAlive: true },
  '/statistics': { title: 'Statistics', icon: 'statistics', keepAlive: true },
  '/presales-loop': { title: 'PreSales Loop', icon: 'loop', keepAlive: true },
  '/news': { title: 'News', icon: 'news', keepAlive: true },
  '/cleanup': { title: 'Clean-up', icon: 'settings', keepAlive: true },
  '/settings': { title: 'Settings', icon: 'settings', keepAlive: true },
  '/linkedin': { title: 'LinkedIn', icon: 'linkedin', keepAlive: true },
};

/** The tab an address belongs to, or null for addresses without a tab (unknown pages). */
export function tabSpecFor(pathname: string): TabSpec | null {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (STATIC[path]) return { key: path, ...STATIC[path] };
  if (path === '/wiki' || path.startsWith('/wiki/')) return { key: '/wiki', title: 'Wiki', icon: 'wiki', keepAlive: true };
  let m = path.match(/^\/accounts\/(\d+)\/linkedin$/);
  if (m) return { key: path, title: 'LinkedIn', icon: 'linkedin', keepAlive: true, dynamic: true };
  m = path.match(/^\/accounts\/(\d+)$/);
  if (m) return { key: path, title: 'Account', icon: 'account', keepAlive: true, dynamic: true };
  m = path.match(/^\/opportunities\/(\d+)$/);
  if (m) return { key: path, title: 'Opportunity', icon: 'opportunity', keepAlive: true, dynamic: true };
  return null;
}

/** Record a visit: add the tab or move it to the front, remember its address, and keep at most MAX_TABS. */
export function visitTab(tabs: PageTab[], spec: TabSpec, url: string, clock: number, max = MAX_TABS): PageTab[] {
  const existing = tabs.find((t) => t.key === spec.key);
  let next: PageTab[];
  if (existing) {
    next = tabs.map((t) => (t.key === spec.key ? { ...t, url, used: clock } : t));
  } else {
    next = [...tabs, { ...spec, url, used: clock }];
  }
  while (next.length > max) {
    // drop the least recently used tab, never the one just visited
    const victim = next.filter((t) => t.key !== spec.key).sort((a, b) => a.used - b.used)[0];
    if (!victim) break;
    next = next.filter((t) => t.key !== victim.key);
  }
  return next;
}

/**
 * The address a navigation link to `path` should open: the most recently used remembered page in
 * that area (`/opportunities` also covers `/opportunities/12`), else `path` itself.
 */
export function lastUrlFor(tabs: PageTab[], path: string): string {
  const inArea = (key: string) => key === path || (path !== '/' && key.startsWith(`${path}/`));
  const hit = tabs.filter((t) => inArea(t.key)).sort((a, b) => b.used - a.used)[0];
  return hit ? hit.url : path;
}

/** True while a page of that area is remembered in the background (not the current one). */
export function isKeptFor(tabs: PageTab[], path: string, activeKey: string | null): boolean {
  return tabs.some((t) => t.keepAlive && t.key !== activeKey && (t.key === path || (path !== '/' && t.key.startsWith(`${path}/`))));
}

const STORAGE_KEY = 'bxPageTabs';

/** The list (not the page contents) survives a reload within the browser session. */
export function loadTabs(): PageTab[] {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((t) => t && typeof t.key === 'string' && typeof t.url === 'string')
      .map((t) => {
        const spec = tabSpecFor(t.key);
        return spec ? { ...spec, url: t.url, used: Number(t.used) || 0 } : null;
      })
      .filter((t): t is PageTab => !!t)
      .slice(0, MAX_TABS);
  } catch {
    return [];
  }
}

export function saveTabs(tabs: PageTab[]) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(tabs.map(({ key, url, used }) => ({ key, url, used }))));
  } catch {
    /* storage unavailable */
  }
}
