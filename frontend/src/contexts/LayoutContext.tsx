import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { applyAppearance, getMode, resolveMode, saveMode, type ThemeMode } from '../utils/layout/layoutManager';

interface LayoutContextValue {
  /** Appearance as chosen (may be `system`). */
  mode: ThemeMode;
  /** What the app actually renders right now. */
  resolvedMode: 'light' | 'dark';
  setMode: (mode: ThemeMode) => void;
  /** Flip between light and dark (the quick toggle in the dock). */
  toggleMode: () => void;
}

const LayoutContext = createContext<LayoutContextValue | null>(null);

/**
 * One source of truth for the appearance (light / dark / system), shared by the dock toggle,
 * the Settings picker and the command palette. Bubble is the only layout.
 */
export function LayoutProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<ThemeMode>(() => getMode());
  // Bumped when the OS colour scheme flips so `system` re-resolves.
  const [osTick, setOsTick] = useState(0);

  const resolvedMode = useMemo(() => resolveMode(mode), [mode, osTick]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep <html> in sync with whatever the state says.
  useEffect(() => {
    applyAppearance(mode);
  }, [mode, osTick]);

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

  const setMode = useCallback((m: ThemeMode) => {
    saveMode(m);
    setModeState(m);
  }, []);

  const toggleMode = useCallback(() => {
    setMode(resolveMode(mode) === 'dark' ? 'light' : 'dark');
  }, [mode, setMode]);

  const value = useMemo(
    () => ({ mode, resolvedMode, setMode, toggleMode }),
    [mode, resolvedMode, setMode, toggleMode],
  );

  return <LayoutContext.Provider value={value}>{children}</LayoutContext.Provider>;
}

export function useLayoutContext(): LayoutContextValue {
  const ctx = useContext(LayoutContext);
  if (!ctx) throw new Error('useLayoutContext must be used within a LayoutProvider');
  return ctx;
}
