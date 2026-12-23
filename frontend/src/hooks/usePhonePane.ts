import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PHONE_QUERY, paneBefore, paneOf, type Pane, type PaneState } from '../utils/layout/phonePane';

export interface PhonePane {
  pane: Pane;
  /** Show a pane as a new history entry. `search` is the address of what it shows; without it the address stays. */
  show: (pane: Pane, search?: string) => void;
  /** To the list this pane belongs to; null on the first pane. */
  back: { to: Pane; go: () => void } | null;
}

/**
 * The one pane the workspace shows at phone width, kept in the browser history so that Back works.
 * Returns null on wider windows, where every pane is visible.
 */
export function usePhonePane(): PhonePane | null {
  const location = useLocation();
  const navigate = useNavigate();
  const [phone, setPhone] = useState(() => window.matchMedia?.(PHONE_QUERY).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(PHONE_QUERY);
    if (!query) return;
    const update = () => setPhone(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  const state = location.state as PaneState | null;
  const pane = paneOf(state, location.search);
  // An address without a note shows the accounts, also after the newest note was selected and written into it
  const settle = phone && !state?.pane && pane === 'accounts';
  useEffect(() => {
    if (settle) navigate({ search: window.location.search }, { replace: true, state: { pane: 'accounts' } });
  }, [settle, navigate]);

  const show = useCallback((next: Pane, search?: string) => {
    if (next === pane) return;
    navigate({ search: search ?? window.location.search }, { state: { pane: next, from: pane } });
  }, [navigate, pane]);

  if (!phone) return null;
  const to = paneBefore(pane);
  const go = () => {
    if (state?.from === to) navigate(-1);
    else navigate({ search: window.location.search }, { replace: true, state: { pane: to } });
  };
  return { pane, show, back: to && { to, go } };
}

/** The state of the current history entry, for code that replaces the address and must keep the pane. */
export const currentPaneState = (): PaneState | null => window.history.state?.usr ?? null;
