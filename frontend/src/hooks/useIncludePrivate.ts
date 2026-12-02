import { useCallback, useEffect, useState } from 'react';
import { arePersonalAccountsLoaded, readIncludePrivate, useHidePersonalAccounts, writeIncludePrivate } from '../utils/account/personalAccounts';
import { getAccounts } from '../services/api/accounts.api';

/**
 * "Include private" for one page (false while "Hide personal accounts" is on): personal accounts take part in that page's cross-account
 * views until you leave it. Kept in sessionStorage per page key (survives page changes inside
 * the session, not a browser restart).
 */
export function useIncludePrivate(pageKey: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => readIncludePrivate(pageKey));
  // "Hide personal accounts" wins: personal accounts are gone, whatever the page switch says
  const hide = useHidePersonalAccounts();
  useEffect(() => { setOn(readIncludePrivate(pageKey)); }, [pageKey]);
  const set = useCallback((value: boolean) => {
    writeIncludePrivate(pageKey, value);
    setOn(value);
  }, [pageKey]);
  return [on && !hide, set];
}

/** Makes sure the personal-account store is filled once (cheap: one account list, shared). */
export function useEnsurePersonalLoaded() {
  useEffect(() => {
    if (!arePersonalAccountsLoaded()) void getAccounts().catch(() => undefined);
  }, []);
}
