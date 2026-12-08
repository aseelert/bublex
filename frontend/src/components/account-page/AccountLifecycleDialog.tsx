/**
 * Archive / empty / delete an account, with the plan in plain words.
 * Opened from the account page and from Settings -> Accounts. Loads GET /api/accounts/{id}/impact and shows
 * the real counts for three choices: Archive (reversible), Archive and remove its content (irreversible
 * part, typed name, backup first) and Delete permanently (typed name).
 */
import { useCallback, useEffect, useState } from 'react';
import { Archive, ArchiveRestore, Trash2, Eraser, X, ShieldCheck, Loader2 } from 'lucide-react';
import {
  deleteAccount, getAccountImpact, purgeAccountContent, restoreAccount, archiveAccount,
  type AccountImpact, type PurgeContentResult,
} from '../../services/api';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import {
  archiveSentences, confirmNameMatches, deleteSentences, formatArchiveDate, impactWarnings, plural, purgeSentences,
} from '../../utils/account/archivePlan';
import { archiveWithUndo } from '../archive/archiveWithUndo';
import { showToast } from '../common/Toast';

export type AccountLifecycleEvent = 'archived' | 'restored' | 'purged' | 'deleted';

interface Props {
  accountId: number;
  accountName: string;
  onClose: () => void;
  /** Called after something changed, so the page or list reloads. */
  onChanged: (event: AccountLifecycleEvent) => void | Promise<void>;
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="alc-bullets">
      {items.map((t) => <li key={t}>{t}</li>)}
    </ul>
  );
}

export default function AccountLifecycleDialog({ accountId, accountName, onClose, onChanged }: Props) {
  const [impact, setImpact] = useState<AccountImpact | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState<'' | 'archive' | 'restore' | 'purge' | 'delete'>('');
  const [purgeTyped, setPurgeTyped] = useState('');
  const [deleteTyped, setDeleteTyped] = useState('');
  const [error, setError] = useState('');
  const [purged, setPurged] = useState<PurgeContentResult | null>(null);

  useEscapeClose(onClose);

  const load = useCallback(async () => {
    try {
      setImpact(await getAccountImpact(accountId));
      setLoadError('');
    } catch (e) {
      console.error('Impact failed', e);
      setLoadError('Could not load what this account contains.');
    }
  }, [accountId]);
  useEffect(() => { void load(); }, [load]);

  const name = impact?.account.name ?? accountName;
  const archivedAt = impact?.account.archived_at ?? null;
  const isArchived = !!archivedAt;

  const doArchive = async () => {
    setBusy('archive'); setError('');
    const ok = await archiveWithUndo('account', accountId, name, (event) => onChanged(event));
    setBusy('');
    if (!ok) { setError('Could not archive the account.'); return; }
    onClose();
  };

  /** "Archive first" inline in the remove-content card: archives, keeps the dialog open. */
  const archiveFirst = async () => {
    setBusy('archive'); setError('');
    try {
      await archiveAccount(accountId);
      await load();
      await onChanged('archived');
    } catch { setError('Could not archive the account.'); }
    setBusy('');
  };

  const doRestore = async () => {
    setBusy('restore'); setError('');
    try {
      await restoreAccount(accountId);
      showToast('Account restored.', 'success');
      await onChanged('restored');
      onClose();
    } catch { setError('Could not restore the account.'); setBusy(''); }
  };

  const doPurge = async () => {
    setBusy('purge'); setError('');
    try {
      const result = await purgeAccountContent(accountId, purgeTyped.trim());
      setPurged(result);
      setPurgeTyped('');
      await load();
      await onChanged('purged');
    } catch (e: unknown) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof detail === 'string' ? detail : 'Could not remove the content. Nothing was deleted if the backup failed.');
    }
    setBusy('');
  };

  const doDelete = async () => {
    setBusy('delete'); setError('');
    try {
      await deleteAccount(accountId);
      showToast('Account deleted permanently.', 'success');
      await onChanged('deleted');
      onClose();
    } catch { setError('Could not delete the account.'); setBusy(''); }
  };

  const c = impact?.counts;
  const warnings = impact ? impactWarnings(impact) : [];

  return (
    <div role="presentation" className="modal-backdrop alc-backdrop" onClick={onClose}>
      <div className="modal-content alc" role="dialog" aria-modal="true" aria-label="Archive or delete account" onClick={(e) => e.stopPropagation()}>
        <div className="alc-head">
          <div>
            <h3>What should happen to <span className={ACCOUNT_NAME_CLASS}>{name}</span>?</h3>
            <p>
              {isArchived
                ? `Archived on ${formatArchiveDate(archivedAt)}. It is hidden everywhere and can be restored at any time.`
                : 'Pick what suits you. Archive is safe: you can bring everything back later.'}
            </p>
          </div>
          <button type="button" className="alc-x" onClick={onClose} aria-label="Close"><X className="w-5 h-5" /></button>
        </div>

        {loadError && <div className="alc-msg alc-msg-err" role="alert">{loadError}</div>}
        {!impact && !loadError && <div className="alc-loading"><Loader2 className="w-4 h-4 animate-spin" /> Counting what is in this account...</div>}

        {impact && c && (
          <>
            <div className="alc-tiles" aria-label="What is in this account">
              {([
                ['Notes', c.notes], ['Activities', c.activities], ['Opportunities', c.opportunities],
                ['Files', c.files], ['Team', c.team], ['Customers', c.customers],
              ] as Array<[string, number]>).map(([label, n]) => (
                <div key={label} className="alc-tile"><b>{n}</b><span>{label}</span></div>
              ))}
            </div>
            {warnings.length > 0 && <p className="alc-warn">{warnings.join(' ')}</p>}

            {/* 1. Archive */}
            <section className="alc-card alc-card-rec">
              <div className="alc-card-h">
                {isArchived ? <ArchiveRestore className="w-5 h-5" /> : <Archive className="w-5 h-5" />}
                <h4>{isArchived ? 'This account is archived' : 'Archive account'}</h4>
                {!isArchived && <span className="alc-pill">Recommended</span>}
              </div>
              {isArchived ? (
                <>
                  <Bullets items={['Restore brings the account back exactly as it was, with everything in it (unless you removed its content).']} />
                  <div className="alc-actions">
                    <button type="button" className="alc-btn alc-btn-pri" onClick={() => void doRestore()} disabled={!!busy}>
                      <ArchiveRestore className="w-4 h-4" /> {busy === 'restore' ? 'Restoring...' : 'Restore account'}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <Bullets items={archiveSentences(impact)} />
                  <div className="alc-actions">
                    <button type="button" className="alc-btn alc-btn-pri" onClick={() => void doArchive()} disabled={!!busy}>
                      <Archive className="w-4 h-4" /> {busy === 'archive' ? 'Archiving...' : 'Archive account'}
                    </button>
                  </div>
                </>
              )}
            </section>

            {/* 2. Archive and remove its content */}
            <section className="alc-card">
              <div className="alc-card-h">
                <Eraser className="w-5 h-5" />
                <h4>Archive and remove its content</h4>
                <span className="alc-pill alc-pill-warn">Cannot be undone</span>
              </div>
              <Bullets items={purgeSentences(impact)} />
              {purged ? (
                <div className="alc-msg alc-msg-ok" role="status">
                  <ShieldCheck className="w-4 h-4" />
                  <div>
                    Removed {plural(purged.deleted.notes, 'note')}, {plural(purged.deleted.activities, 'activity', 'activities')},
                    {' '}{plural(purged.deleted.opportunities, 'opportunity', 'opportunities')} and {plural(purged.deleted.files, 'file')}.
                    The account stays archived. Backup copy: <code className="alc-path">{purged.backup_path}</code>
                  </div>
                </div>
              ) : !isArchived ? (
                <div className="alc-actions">
                  <span className="alc-hint">Only an archived account can have its content removed.</span>
                  <button type="button" className="alc-btn" onClick={() => void archiveFirst()} disabled={!!busy}>
                    <Archive className="w-4 h-4" /> {busy === 'archive' ? 'Archiving...' : 'Archive first'}
                  </button>
                </div>
              ) : (
                <div className="alc-confirm">
                  <label htmlFor="alc-purge-name">Type the account name to confirm: <b className={ACCOUNT_NAME_CLASS}>{name}</b></label>
                  <div className="alc-actions">
                    <input id="alc-purge-name" value={purgeTyped} onChange={(e) => setPurgeTyped(e.target.value)} placeholder="Account name" autoComplete="off" />
                    <button type="button" className="alc-btn alc-btn-red" onClick={() => void doPurge()}
                      disabled={!!busy || !confirmNameMatches(purgeTyped, name)}>
                      <Eraser className="w-4 h-4" /> {busy === 'purge' ? 'Backing up and removing...' : 'Remove content'}
                    </button>
                  </div>
                </div>
              )}
            </section>

            {/* 3. Delete */}
            <section className="alc-card alc-card-danger">
              <div className="alc-card-h">
                <Trash2 className="w-5 h-5" />
                <h4>Delete account permanently</h4>
                <span className="alc-pill alc-pill-warn">Cannot be undone</span>
              </div>
              <Bullets items={deleteSentences(impact)} />
              <div className="alc-confirm">
                <label htmlFor="alc-delete-name">Type the account name to confirm: <b className={ACCOUNT_NAME_CLASS}>{name}</b></label>
                <div className="alc-actions">
                  <input id="alc-delete-name" value={deleteTyped} onChange={(e) => setDeleteTyped(e.target.value)} placeholder="Account name" autoComplete="off" />
                  <button type="button" className="alc-btn alc-btn-red" onClick={() => void doDelete()}
                    disabled={!!busy || !confirmNameMatches(deleteTyped, name)}>
                    <Trash2 className="w-4 h-4" /> {busy === 'delete' ? 'Deleting...' : 'Delete permanently'}
                  </button>
                </div>
              </div>
            </section>
          </>
        )}

        {error && <div className="alc-msg alc-msg-err" role="alert">{error}</div>}
        <div className="alc-foot"><button type="button" className="alc-btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}
