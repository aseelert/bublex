import { useState } from 'react';
import { Lock, Save } from 'lucide-react';
import type { BackupSettings } from '../../../types';
import { updateBackupEncryption } from '../../../services/api/backup.api';
import { getErrorMessage } from '../../../utils/errorHandler';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

interface BackupEncryptionCardProps {
  backupSettings: BackupSettings;
  onUpdated: (settings: BackupSettings) => void;
}

/**
 * Optional passphrase encryption of new backup files. The passphrase goes to the server once, is stored
 * in a private key file there (never in the database) and is never shown again.
 */
export function BackupEncryptionCard({ backupSettings, onUpdated }: BackupEncryptionCardProps) {
  const [passphrase, setPassphrase] = useState('');
  useUnsavedInput(!!passphrase);
  const [replaceKey, setReplaceKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const enabled = !!backupSettings.encrypt_backups;
  const keyConfigured = !!backupSettings.key_configured;
  const available = !!backupSettings.encryption_available; // off: the card only stays to switch the encryption off
  const keyFromEnv = backupSettings.key_source === 'env';

  const apply = async (nextEnabled: boolean) => {
    setBusy(true);
    setMessage(null);
    try {
      const updated = await updateBackupEncryption({
        enabled: nextEnabled,
        passphrase: passphrase || undefined,
        replace_key: replaceKey,
      });
      onUpdated(updated);
      setPassphrase('');
      setReplaceKey(false);
      setMessage({ ok: true, text: nextEnabled ? 'New backups will be encrypted.' : 'New backups will not be encrypted.' });
    } catch (e) {
      setMessage({ ok: false, text: getErrorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
      <h3 id="sc-backup-encryption" className="text-base font-semibold text-apple-gray-900 mb-1 flex items-center gap-2">
        <Lock className="w-4 h-4" /> Encrypt backups
      </h3>
      <p className="text-sm text-apple-gray-700 mb-4">
        Backup files are encrypted with your passphrase (AES-256-GCM), so a copy in cloud storage or on a lost disk cannot be read without it.
        The live database on this computer stays unencrypted.
      </p>

      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-sm font-medium text-apple-gray-700">
              {enabled ? 'On: new backups are encrypted' : 'Off: new backups are plain files'}
            </div>
            <div className="text-xs text-apple-gray-500">
              {keyConfigured
                ? keyFromEnv
                  ? 'A passphrase is provided by the environment variable BUBLEX_BACKUP_PASSPHRASE.'
                  : `A passphrase is stored in ${backupSettings.key_file ?? 'the key file'} (readable only by your user).`
                : 'No passphrase is stored yet.'}
            </div>
          </div>
          <span className={`px-2 py-0.5 rounded text-xs font-medium ${enabled ? 'bg-success-light text-success-dark' : 'bg-apple-gray-200 text-apple-gray-700'}`}>
            {enabled ? 'ENCRYPTED' : 'PLAIN'}
          </span>
        </div>

        {!available && (
          <div role="note" className="p-3 rounded-lg text-sm bg-warning-light text-warning-dark">
            The feature <b>Encrypted backups</b> is switched off, but new backups are still encrypted. Turn the encryption off here, or switch the feature on again in Settings, Admin, Features.
          </div>
        )}

        {available && !keyFromEnv && (
          <div>
            <label className="block text-sm font-medium text-apple-gray-700 mb-1">
              {keyConfigured ? 'Replace the passphrase (optional)' : 'Passphrase (at least 10 characters)'}
            </label>
            <input
              type="password"
              autoComplete="new-password"
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
            />
            {keyConfigured && passphrase && (
              <label className="flex items-start gap-2 text-xs text-apple-gray-700 mt-2">
                <input type="checkbox" checked={replaceKey} onChange={(e) => setReplaceKey(e.target.checked)} className="mt-0.5" />
                <span>Replace the stored passphrase. Backups made with the old one can only be opened with the old one, keep it.</span>
              </label>
            )}
          </div>
        )}

        <div className="text-xs text-apple-gray-500 space-y-1">
          <p>Keep the passphrase somewhere safe as well: without it encrypted backups cannot be opened, by anyone.</p>
          <p>Backups made before you switched this on stay unencrypted until the retention period removes them.</p>
        </div>

        {message && (
          <div className={`p-3 rounded-lg text-sm ${message.ok ? 'bg-success-light text-success-dark' : 'bg-error-light text-error-dark'}`}>
            {message.text}
          </div>
        )}

        <div className="flex gap-2">
          {available && <button
            onClick={() => apply(true)}
            disabled={busy || (!keyConfigured && passphrase.length === 0)}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors disabled:opacity-50"
          >
            <Save className="w-4 h-4" />
            {enabled ? 'Save' : 'Turn on encryption'}
          </button>}
          {enabled && (
            <button
              onClick={() => apply(false)}
              disabled={busy}
              className="px-4 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200 transition-colors"
            >
              Turn off
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
