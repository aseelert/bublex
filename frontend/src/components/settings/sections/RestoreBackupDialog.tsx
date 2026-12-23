import { useRef, useState } from 'react';
import { AlertTriangle, Check, Lock, RefreshCw, X } from 'lucide-react';
import type { BackupFileInfo, RestoreReport } from '../../../types';
import { restoreBackup } from '../../../services/api/backup.api';
import { getErrorMessage } from '../../../utils/errorHandler';
import { describeCountChanges, isRestoreConfirmed, restoreWarning, RESTORE_CONFIRM_WORD } from '../../../utils/backups/backupStatus';
import { useEscapeClose } from '../../../hooks/useDialogClose';
import { useFocusTrap } from '../../../hooks/useFocusTrap';

interface RestoreBackupDialogProps {
  backup: BackupFileInfo;
  /** A passphrase is stored on the server (key file or environment), so an empty field is fine. */
  keyConfigured: boolean;
  onClose: () => void;
  /** Called after a successful restore so the lists reload. */
  onRestored: () => void;
}

/**
 * Explicit confirmation before the database is replaced. The person has to type RESTORE; encrypted
 * backups also ask for the passphrase (empty = use the stored key). The result lists what was done and
 * how to undo it.
 */
export function RestoreBackupDialog({ backup, keyConfigured, onClose, onRestored }: RestoreBackupDialogProps) {
  const [typed, setTyped] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<RestoreReport | null>(null);

  const needsPassphrase = !!backup.encrypted;
  const passphraseOk = !needsPassphrase || keyConfigured || passphrase.length > 0;
  const canSubmit = isRestoreConfirmed(typed) && passphraseOk && !busy;

  const handleRestore = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await restoreBackup(backup.filename, backup.source === 'safety' ? 'safety' : 'backup', passphrase || undefined);
      setReport(result);
      setPassphrase('');
      onRestored();
    } catch (e) {
      setError(getErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (!busy) onClose();
  };

  useEscapeClose(close);
  const boxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(boxRef);

  return (
    <div role="presentation" className="modal-backdrop" onClick={close}>
      <div ref={boxRef} className="modal-content max-w-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="Restore backup">
        <div className="flex items-start justify-between gap-4 mb-4">
          <h3 className="text-xl font-semibold text-apple-gray-900">{report ? 'Restore finished' : 'Restore this backup?'}</h3>
          <button onClick={close} className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors" aria-label="Close" disabled={busy}>
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>

        {report ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-success-dark">
              <Check className="w-5 h-5" />
              <span className="font-medium">Restored from {report.restored_from}</span>
            </div>
            <ul className="text-sm text-apple-gray-700 list-disc list-inside space-y-1">
              {report.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ul>
            <div className="text-sm bg-apple-gray-50 rounded-lg p-3 space-y-0.5">
              {describeCountChanges(report.before, report.after).map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
            {report.undo && <p className="text-sm text-apple-gray-700">{report.undo}</p>}
            <p className="text-xs text-apple-gray-500">
              Reload the page to see the restored data. The search index is rebuilt in the background; AI search may miss some notes until it is done.
            </p>
            <div className="flex justify-end gap-3">
              <button className="btn btn-secondary" onClick={onClose}>Close</button>
              <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload page</button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="p-3 rounded-lg bg-warning-light border border-warning text-sm text-apple-gray-800 flex gap-2">
              <AlertTriangle className="w-5 h-5 flex-shrink-0 text-warning-dark mt-0.5" />
              <div>
                <p className="font-medium mb-1">{backup.filename}</p>
                <p>{restoreWarning(backup)}</p>
              </div>
            </div>
            <ul className="text-sm text-apple-gray-700 list-disc list-inside space-y-1">
              <li>The backup is checked first. If it is damaged, nothing is changed.</li>
              <li>The current database is saved as a safety copy before it is replaced.</li>
              <li>The app pauses for a few seconds while the file is swapped.</li>
              <li>Backup settings (folder, schedule, encryption) stay as they are now.</li>
            </ul>

            {needsPassphrase && (
              <div>
                <label className="block text-sm font-medium text-apple-gray-700 mb-1 flex items-center gap-1">
                  <Lock className="w-4 h-4" /> Passphrase of this backup
                </label>
                <input
                  type="password"
                  autoComplete="off"
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  placeholder={keyConfigured ? 'Leave empty to use the stored passphrase' : 'Required'}
                  className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                />
              </div>
            )}

            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-1">
                Type {RESTORE_CONFIRM_WORD} to confirm
              </label>
              <input
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                autoComplete="off"
                className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
            </div>

            {error && <div className="p-3 rounded-lg bg-error-light border border-error text-sm text-error-dark">{error}</div>}

            <div className="flex justify-end gap-3">
              <button className="btn btn-secondary" onClick={close} disabled={busy}>Cancel</button>
              <button
                className={`btn ${canSubmit ? 'btn-primary' : 'bg-apple-gray-200 text-apple-gray-500 cursor-not-allowed'}`}
                onClick={handleRestore}
                disabled={!canSubmit}
              >
                {busy ? (
                  <span className="flex items-center gap-2"><RefreshCw className="w-4 h-4 animate-spin" /> Restoring…</span>
                ) : (
                  'Restore database'
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
