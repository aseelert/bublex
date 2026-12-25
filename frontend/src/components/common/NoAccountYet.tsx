import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getAccountsOutOfSight } from '../../services/api/accounts.api';
import { updateUserPreferences } from '../../services/api/user-preferences.api';
import { showToast } from './Toast';

export const ADD_ACCOUNT_PATH = '/settings?section=accounts';
const ARCHIVED_ACCOUNTS_PATH = '/settings?section=archive';
const BUTTON = 'inline-block px-4 py-2 bg-primary text-white text-sm font-medium rounded-lg hover:bg-primary-dark transition-colors';

/** Shown where an account is needed and there is none: says so and leads to the place to add one. Accounts that are
 *  only hidden as personal or archived are named instead. */
export default function NoAccountYet({ className = '', onLeave }: { className?: string; onLeave?: () => void }) {
  const [out, setOut] = useState<'none' | 'personal' | 'archived'>('none');
  useEffect(() => {
    let alive = true;
    getAccountsOutOfSight().then((found) => { if (alive) setOut(found); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);
  const showPersonal = () => updateUserPreferences({ hide_personal_accounts: false })
    .catch(() => showToast('Could not show the personal accounts.', 'error'));
  return (
    <div className={`text-center text-sm text-apple-gray-500 p-6 ${className}`}>
      <p className="mb-3">
        {out === 'personal' ? 'Only personal accounts are left, and they are hidden.'
          : out === 'archived' ? 'All accounts are archived. Restore one or add a new one.'
            : 'No accounts yet. Add a customer or a project first.'}
      </p>
      {out === 'personal' ? <button type="button" onClick={showPersonal} className={BUTTON}>Show personal accounts</button>
        : out === 'archived' ? <Link to={ARCHIVED_ACCOUNTS_PATH} onClick={onLeave} className={BUTTON}>Archived accounts</Link>
          : <Link to={ADD_ACCOUNT_PATH} onClick={onLeave} className={BUTTON}>Add account</Link>}
    </div>
  );
}
