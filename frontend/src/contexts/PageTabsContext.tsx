/**
 * Remember open pages: the React side (logic in utils/tabs/pageTabs.ts).
 *
 * `RoutedPages` (App.tsx) keeps the pages you opened mounted and hidden while another page is
 * shown, so a page keeps its state (filters, a generated report, results). The dock (and the
 * Insights top bar) link to the last address of each page through `urlFor`, so clicking an icon
 * brings the page back as you left it. A hidden page renders with its own last address and knows
 * it is hidden through `useIsActiveTab()`: global keyboard shortcuts and the navigation check it.
 */
import { createContext, useContext } from 'react';
import type { PageTab } from '../utils/tabs/pageTabs';

export interface PageTabsValue {
  enabled: boolean;
  tabs: PageTab[];
  activeKey: string | null;
  /** Where a navigation link to `path` should go: the page's last address while it is remembered. */
  urlFor: (path: string) => string;
  /** True while the page behind `path` is kept open in the background. */
  isKept: (path: string) => boolean;
}

export const PageTabsContext = createContext<PageTabsValue>({
  enabled: false, tabs: [], activeKey: null, urlFor: (p) => p, isKept: () => false,
});

/** False inside a page that is kept open in the background. */
export const ActiveTabContext = createContext<boolean>(true);

export const usePageTabs = () => useContext(PageTabsContext);
export const useIsActiveTab = () => useContext(ActiveTabContext);
