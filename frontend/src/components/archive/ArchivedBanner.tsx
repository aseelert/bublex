import { useState } from 'react';
import { Archive } from 'lucide-react';
import { restoreAccount } from '../../services/api';
import AccountLifecycleDialog, { type AccountLifecycleEvent } from '../account-page/AccountLifecycleDialog';
import { showToast } from '../common/Toast';
import { formatArchiveDate } from '../../utils/account/archivePlan';

/** Shown on top of an archived account's page: it is hidden everywhere else, Restore brings it back. */
export default function ArchivedBanner({ accountId, accountName, archivedAt, onChanged }: {
  accountId: number;
  accountName: string;
  archivedAt: string;
  onChanged: (event: AccountLifecycleEvent) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const restore = async () => {
    setBusy(true);
    try {
      await restoreAccount(accountId);
      showToast('Account restored.', 'success');
      await onChanged('restored');
    } catch {
      showToast('Could not restore the account.', 'error');
    }
    setBusy(false);
  };
  return (
    <div className="arc-banner" role="status">
      <Archive className="w-5 h-5" />
      <div className="arc-banner-tx">
        <b>This account is archived</b> since {formatArchiveDate(archivedAt)}. It is hidden from lists, Home, Today, search and the AI.
      </div>
      <button type="button" className="alc-btn alc-btn-pri" onClick={() => void restore()} disabled={busy}>{busy ? 'Restoring...' : 'Restore'}</button>
      <button type="button" className="alc-btn" onClick={() => setOpen(true)}>More options…</button>
      {open && <AccountLifecycleDialog accountId={accountId} accountName={accountName} onClose={() => setOpen(false)} onChanged={onChanged} />}
    </div>
  );
}
