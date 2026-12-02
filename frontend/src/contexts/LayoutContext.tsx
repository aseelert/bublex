import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  applyAppearance,
  getChrome,
  getLayout,
  getMode,
  resolveMode,
  saveChrome,
  saveMode,
  setLayout as persistLayout,
  type NavChrome,
  type LayoutName,
  type ThemeMode,
} from '../utils/layout/layoutManager';

interface LayoutContextValue {
  layout: LayoutName;
  setLayout: (l: LayoutName) => void;
  /** Saved appearance of every layout (a layout can be edited while another is active). */
  modes: Record<LayoutName, ThemeMode>;
  /** Appearance of the ACTIVE layout, as chosen (may be `system`). */
  mode: ThemeMode;
  /** What the active layout actually renders right now. */
  resolvedMode: 'light' | 'dark';
  setMode: (layout: LayoutName, mode: ThemeMode) => void;
  /** Flip the active layout between light and dark (the quick toggle in the top bar). */
  toggleMode: () => void;
  /** Side rail + top bar of every layout in light mode (a layout can be edited while another is active). */
  chromes: Record<LayoutName, NavChrome>;
  setChrome: (layout: LayoutName, c: NavChrome) => void;
}

const LayoutContext = createContext<LayoutContextValue | null>(null);

/**
 * One source of truth for the active workspace layout and its appearance,
 * shared by the header switcher, the Settings picker, and MainPage's renderer —
 * so the quick switch and the canonical list always agree.
 */
export function LayoutProvider({ children }: { children: ReactNode }) {
  const [layout, setLayoutState] = useState<LayoutName>(getLayout());
  const [modes, setModes] = useState<Record<LayoutName, ThemeMode>>(() => ({
    insights: getMode('insights'),
    bubble: getMode('bubble'),
  }));
  const [chromes, setChromes] = useState<Record<LayoutName, NavChrome>>(() => ({
    insights: getChrome('insights'),
    bubble: getChrome('bubble'),
  }));
  // Bumped when the OS colour scheme flips so `system` re-resolves.
  const [osTick, setOsTick] = useState(0);

  const mode = modes[layout];
  const chrome = chromes[layout];
  const resolvedMode = useMemo(() => resolveMode(mode), [mode, osTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep <html> in sync with whatever the state says (covers every setter).
  useEffect(() => {
    applyAppearance(layout, mode, chrome);
  }, [layout, mode, chrome, osTick]);

  // `system` follows the OS live.
  useEffect(() => {
    if (mode !== 'system') return;
    let mq: MediaQueryList;
    try {
      mq = window.matchMedia('(prefers-color-scheme: dark)');
    } catch {
      return;
    }
    const onChange = () => setOsTick((t) => t + 1);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [mode]);

  const setLayout = useCallback((l: LayoutName) => {
    persistLayout(l); // persists + applies data attributes
    setLayoutState(l);
  }, []);

  const setMode = useCallback((l: LayoutName, m: ThemeMode) => {
    saveMode(l, m);
    setModes((prev) => ({ ...prev, [l]: m }));
  }, []);

  const toggleMode = useCallback(() => {
    setMode(layout, resolveMode(modes[layout]) === 'dark' ? 'light' : 'dark');
  }, [layout, modes, setMode]);

  const setChrome = useCallback((l: LayoutName, c: NavChrome) => {
    saveChrome(l, c);
    setChromes((prev) => ({ ...prev, [l]: c }));
  }, []);

  const value = useMemo(
    () => ({ layout, setLayout, modes, mode, resolvedMode, setMode, toggleMode, chromes, setChrome }),
    [layout, setLayout, modes, mode, resolvedMode, setMode, toggleMode, chromes, setChrome],
  );

  return <LayoutContext.Provider value={value}>{children}</LayoutContext.Provider>;
}

/** The layout name, or null outside a LayoutProvider (for shared widgets that also render in isolation). */
export function useOptionalLayout(): LayoutContextValue['layout'] | null {
  return useContext(LayoutContext)?.layout ?? null;
}

export function useLayoutContext(): LayoutContextValue {
  const ctx = useContext(LayoutContext);
  if (!ctx) throw new Error('useLayoutContext must be used within a LayoutProvider');
  return ctx;
}
