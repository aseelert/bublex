import { useEffect, useState } from 'react';
import { getUserPreferences } from '../../services/api';
import { getAccountNameClass } from '../../utils/account';

/** Reads the "Mask account names" privacy setting; returns the blur class for account names ('' when off). */
export function useAccountNameClass(): string {
  const [mask, setMask] = useState(false);
  useEffect(() => {
    let alive = true;
    getUserPreferences().then(p => { if (alive) setMask(!!p?.mask_account_names); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  return getAccountNameClass(mask);
}
