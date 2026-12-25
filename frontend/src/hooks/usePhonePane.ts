import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { PHONE_QUERY, paneBefore, paneOf, type Pane, type PaneState } from '../utils/layout/phonePane';

/** True at phone width; follows the window. */
export function useIsPhone(): boolean {
  const [phone, setPhone] = useState(() => window.matchMedia?.(PHONE_QUERY).matches ?? false);
  useEffect(() => {
    const query = window.matchMedia?.(PHONE_QUERY);
    if (!query) return;
    const update = () => setPhone(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return phone;
}

export interface PhonePane {
  /** The one pane that is shown; null on wider windows, where every pane is visible. */
  pane: Pane | null;
  /**
   * Show a pane as a new history entry. `search` is the address of what it shows; without it the address stays.
   * On wider windows only a new address makes an entry: Back returns to the note that was open before.
   */
  show: (pane: Pane, search?: string) => void;
  /** The list this pane belongs to; null on the first pane and on wider windows. */
  backTo: Pane | null;
  goBack: () => void;
}

/**
 * The one pane the workspace shows at phone width, kept in the browser history so that Back works.
 * `show` and `goBack` never change and read the current pane when they run: rows of a list keep old handlers.
 * On wider windows every pane is visible and only the address counts.
 */
export function usePhonePane(): PhonePane {
  const location = useLocation();
  const navigate = useNavigate();
  const phone = useIsPhone();
  const state = location.state as PaneState | null;
  const pane = phone ? paneOf(state, location.search) : null;
  const now = useRef({ pane, from: state?.from, navigate });
  now.current = { pane, from: state?.from, navigate };

  // An address without a note shows the accounts, also after the newest note was selected and written into it
  const settle = pane === 'accounts' && !state?.pane;
  useEffect(() => {
    if (settle) now.current.navigate({ search: window.location.search }, { replace: true, state: { pane: 'accounts' } });
  }, [settle]);

  const show = useCallback((next: Pane, search?: string) => {
    const { pane: from, navigate: go } = now.current;
    if (!from && search && search !== window.location.search) go({ search });
    if (!from || (next === from && (!search || search === window.location.search))) return;
    go({ search: search ?? window.location.search }, { state: { pane: next, from } });
  }, []);
  const goBack = useCallback(() => {
    const { pane: at, from, navigate: go } = now.current;
    const to = at && paneBefore(at);
    if (!to) return;
    if (from === to) go(-1);
    else go({ search: window.location.search }, { replace: true, state: { pane: to } });
  }, []);

  const backTo = pane && paneBefore(pane);
  return useMemo(() => ({ pane, show, backTo, goBack }), [pane, show, backTo, goBack]);
}

/** The state of the current history entry, for code that replaces the address and must keep the pane. */
export const currentPaneState = (): PaneState | null => window.history.state?.usr ?? null;
