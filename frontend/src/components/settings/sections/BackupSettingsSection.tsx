import { useState, useEffect } from 'react';
import { getBackupFolderStatus, type BackupFolderStatus } from '../../../services/api/backup.api';
import { 
  Save, RefreshCw, Play, Check, AlertCircle, 
  FolderOpen, Clock, Database, FileText, Calendar, Lock, RotateCcw, ShieldCheck 
} from 'lucide-react';
import type { BackupSettings, BackupRunResponse, BackupFileInfo, BackupVerifyResponse } from '../../../types';
import { DirectoryPicker } from '../../common/DirectoryPicker';
import { SectionHeader } from './SectionHeader';
import { useLayoutContext } from '../../../contexts/LayoutContext';
import { BackupEncryptionCard } from './BackupEncryptionCard';
import { AttachmentStorageCard } from './AttachmentStorageCard';
import { RestoreBackupDialog } from './RestoreBackupDialog';
import { verifyBackup } from '../../../services/api/backup.api';
import { getErrorMessage } from '../../../utils/errorHandler';
import { canRestore, integrityBadge, splitBackups } from '../../../utils/backups/backupStatus';

interface BackupSettingsSectionProps {
  backupSettings: BackupSettings | null;
  availableBackups: BackupFileInfo[];
  loadingBackups: boolean;
  runningBackup: boolean;
  backupResult: BackupRunResponse | null;
  onSaveSettings: (settings: {
    backupEnabled: boolean;
    backupDirectory: string;
    backupTime: string;
    retentionDays: number;
  }) => Promise<void>;
  onRunBackupNow: () => Promise<void>;
  onLoadAvailableBackups: () => Promise<void>;
  /** The encryption card returns the updated settings. */
  onSettingsUpdated: (settings: BackupSettings) => void;
}

export function BackupSettingsSection({
  backupSettings,
  availableBackups,
  loadingBackups,
  runningBackup,
  backupResult,
  onSaveSettings,
  onRunBackupNow,
  onLoadAvailableBackups,
  onSettingsUpdated,
}: BackupSettingsSectionProps) {
  const bubble = useLayoutContext().layout === 'bubble';
  const [backupEnabled, setBackupEnabled] = useState(backupSettings?.backup_enabled ?? true);
  const [backupDirectory, setBackupDirectory] = useState(backupSettings?.backup_directory ?? 'backups');
  const [backupTime, setBackupTime] = useState(backupSettings?.backup_time ?? '02:00');
  const [retentionDays, setRetentionDays] = useState(backupSettings?.retention_days ?? 7);
  const [showDirectoryPicker, setShowDirectoryPicker] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<BackupFileInfo | null>(null);
  const [verifyResults, setVerifyResults] = useState<Record<string, BackupVerifyResponse>>({});
  const [verifying, setVerifying] = useState<string | null>(null);
  const keyConfigured = !!backupSettings?.key_configured;
  const restoreEnabled = backupSettings?.restore_enabled !== false;
  const { backups: backupFiles, safety: safetyCopies } = splitBackups(availableBackups);

  const handleVerify = async (backup: BackupFileInfo) => {
    setVerifying(backup.filename);
    try {
      const result = await verifyBackup(backup.filename, backup.source === 'safety' ? 'safety' : 'backup');
      setVerifyResults((prev) => ({ ...prev, [backup.filename]: result }));
    } catch (e) {
      setVerifyResults((prev) => ({ ...prev, [backup.filename]: { ok: false, encrypted: !!backup.encrypted, message: getErrorMessage(e) } }));
    } finally {
      setVerifying(null);
    }
  };

  const renderBackupRow = (backup: BackupFileInfo) => {
    const badge = integrityBadge(backup);
    const result = verifyResults[backup.filename];
    const toneClass =
      badge.tone === 'good' ? 'bg-success-light text-success-dark' : badge.tone === 'bad' ? 'bg-error-light text-error-dark' : 'bg-apple-gray-200 text-apple-gray-700';
    const verifyDisabled = verifying === backup.filename || (!!backup.encrypted && !keyConfigured);
    return (
      <div
        key={backup.filepath}
        className="bz-brow flex items-center justify-between gap-3 p-3 bg-apple-gray-50 rounded-lg hover:bg-apple-gray-100 transition-colors"
      >
        <div className="flex items-center gap-3 flex-1 min-w-0">
          <div className={`p-2 rounded-lg ${backup.database_type === 'sqlite' ? 'bg-info-light text-info' : 'bg-techsales-light text-techsales'}`}>
            {backup.encrypted ? <Lock className="w-4 h-4" /> : backup.database_type === 'sqlite' ? <Database className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-apple-gray-900 truncate">{backup.filename}</div>
            <div className="text-xs text-apple-gray-500 flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                {new Date(backup.created_at).toLocaleString()}
              </span>
              <span>{backup.size_formatted}</span>
              <span className="px-2 py-0.5 bg-apple-gray-200 rounded text-xs font-medium">{backup.database_type.toUpperCase()}</span>
              <span className={`px-2 py-0.5 rounded text-xs font-medium ${toneClass}`} title={badge.title}>{badge.label}</span>
            </div>
            {result && (
              <div className={`text-xs mt-1 ${result.ok ? 'text-success-dark' : 'text-error-dark'}`}>{result.message}</div>
            )}
          </div>
        </div>
        {backup.database_type === 'sqlite' && (
          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              onClick={() => handleVerify(backup)}
              disabled={verifyDisabled}
              title={backup.encrypted && !keyConfigured ? 'Enter the passphrase in Restore, or store it under Encrypt backups' : 'Check this backup'}
              className="px-2 py-1 text-xs font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200 disabled:opacity-50 flex items-center gap-1"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              {verifying === backup.filename ? 'Checking…' : 'Verify'}
            </button>
            {restoreEnabled && (
              <button
                onClick={() => setRestoreTarget(backup)}
                disabled={!canRestore(backup)}
                title={canRestore(backup) ? 'Replace the database with this backup' : 'This backup failed its integrity check'}
                className="px-2 py-1 text-xs font-medium bg-apple-blue-600 text-white rounded-lg hover:bg-apple-blue-700 disabled:opacity-50 flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {backup.source === 'safety' ? 'Undo' : 'Restore'}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  // Can the backend open the backup folder? (macOS privacy can block cloud folders such as Box)
  const [folder, setFolder] = useState<BackupFolderStatus | null>(null);
  useEffect(() => {
    getBackupFolderStatus().then(setFolder).catch(() => setFolder(null));
  }, [backupSettings?.backup_directory, backupFiles.length]);

  useEffect(() => {
    if (backupSettings) {
      setBackupEnabled(backupSettings.backup_enabled);
      setBackupDirectory(backupSettings.backup_directory);
      setBackupTime(backupSettings.backup_time);
      setRetentionDays(backupSettings.retention_days);
    }
  }, [backupSettings]);

  const handleSave = async () => {
    await onSaveSettings({
      backupEnabled,
      backupDirectory,
      backupTime,
      retentionDays,
    });
  };

  const handleDirectorySelect = (path: string) => {
    setBackupDirectory(path);
    setShowDirectoryPicker(false);
  };


  const resultBlock = backupResult && (
    <div className={`bz-note ${backupResult.success ? 'bz-note-ok' : 'bz-note-bad'}`}>
      {backupResult.success ? <Check className="w-4 h-4 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" />}
      <div>
        <b>{backupResult.message}</b>
        {backupResult.success && backupResult.sqlite_backup && <small>SQLite: {backupResult.sqlite_backup}</small>}
        {backupResult.success && backupResult.milvus_backup && <small>Milvus: {backupResult.milvus_backup}</small>}
      </div>
    </div>
  );

  if (bubble) {
    const lastBackup = backupSettings?.last_backup_at ? new Date(backupSettings.last_backup_at) : null;
    return (
      <div className="bz-backup space-y-5">
        <SectionHeader
          title="Backup & Scheduler"
          description="Schedule automatic database backups, run one on demand and see the backups that exist."
          badge={<span className={`bz-status ${backupEnabled ? '' : 'bz-status-off'}`}>● {backupEnabled ? `Daily at ${backupTime}` : 'Automatic backups off'}</span>}
        />

        <div className="bz-ai-board">
          <div className="bz-card">
            <div className="bz-card-h"><h3>Schedule</h3></div>
            <div className="bz-srow">
              <div className="bz-tx"><b>Automated backups</b><small>Enable or disable scheduled daily backups</small></div>
              <button
                type="button"
                role="switch"
                aria-checked={backupEnabled}
                aria-label="Automated backups"
                onClick={() => setBackupEnabled(!backupEnabled)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${backupEnabled ? 'bg-apple-blue-600' : 'bg-apple-gray-300'}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${backupEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
            <div className="bz-srow">
              <div className="bz-tx"><b>Backup time</b><small>Daily backup runs at this time (24-hour)</small></div>
              <div className="bz-ctl"><input type="time" value={backupTime} onChange={(e) => setBackupTime(e.target.value)} aria-label="Backup time" /></div>
            </div>
            <div className="bz-srow">
              <div className="bz-tx"><b>Retention</b><small>Backups older than this many days are deleted</small></div>
              <div className="bz-ctl">
                <input type="number" min="1" max="365" value={retentionDays} onChange={(e) => setRetentionDays(parseInt(e.target.value) || 7)} aria-label="Retention period in days" className="bz-num" />
              </div>
            </div>
            <div className="bz-srow bz-srow-col">
              <div className="bz-tx"><b>Backup directory</b><small>Absolute or relative path. Subdirectories are created automatically.</small></div>
              <div className="bz-ctl">
                <input type="text" value={backupDirectory} onChange={(e) => setBackupDirectory(e.target.value)} placeholder="backups" aria-label="Backup directory" />
                <button type="button" onClick={() => setShowDirectoryPicker(true)} className="bz-pill"><FolderOpen className="w-3.5 h-3.5" /> Browse</button>
              </div>
            </div>
            <div className="bz-actions bz-actions-end">
              <button type="button" onClick={handleSave} className="bz-pill bz-pill-pri"><Save className="w-3.5 h-3.5" /> Save settings</button>
            </div>
          </div>

          <div className="bz-card">
            <div className="bz-card-h"><h3>Back up now</h3></div>
            <p className="bz-sub">Run a backup immediately without waiting for the scheduled time.</p>
            <div className="bz-tiles bz-tiles-2">
              <div className="bz-tile bz-tile-mint">
                <small>Last backup</small>
                <b>{lastBackup ? lastBackup.toLocaleDateString() : 'None yet'}</b>
                <small>{lastBackup ? lastBackup.toLocaleTimeString() : 'Run the first one below'}</small>
              </div>
              <div className="bz-tile bz-tile-sky">
                <small>Backups kept</small>
                <b>{backupFiles.length}</b>
                <small>{retentionDays} day retention</small>
              </div>
            </div>
            <div className="bz-actions">
              <button type="button" onClick={onRunBackupNow} disabled={runningBackup} className="bz-pill bz-pill-pri">
                {runningBackup ? <><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Running backup…</> : <><Play className="w-3.5 h-3.5" /> Run backup now</>}
              </button>
            </div>
            {resultBlock}
          </div>
        </div>

        <div className="bz-card">
          <div className="bz-card-h">
            <h3>Available backups</h3>
            <span className="bz-cnt">{backupFiles.length}</span>
            <button type="button" onClick={onLoadAvailableBackups} disabled={loadingBackups} className="bz-pill bz-push">
              <RefreshCw className={`w-3.5 h-3.5 ${loadingBackups ? 'animate-spin' : ''}`} /> Refresh
            </button>
          </div>
          {folder && !folder.readable && (
            // a folder that does not exist yet is normal before the first backup: a calm note, not an error
            /exist/i.test(`${folder.error ?? ''} ${folder.hint ?? ''}`) ? (
              <div className="bz-note" role="status" style={{ background: 'var(--bx-soft, #F2F1F7)', color: 'var(--bx-ink2, #4B4A63)', borderRadius: 14, padding: '10px 14px', margin: '0 0 10px', fontSize: 13, lineHeight: 1.5 }}>
                <b>No backups yet.</b> The folder is created with the first backup.
              </div>
            ) : (
              <div className="bz-warn" role="alert" style={{ background: 'var(--bx-peach, #FDE7E1)', color: 'var(--bx-peach-ink, #8A3A22)', borderRadius: 14, padding: '10px 14px', margin: '0 0 10px', fontSize: 13, lineHeight: 1.5 }}>
                <b>The backup folder cannot be read{folder.error ? ` (${folder.error})` : ''}.</b> {folder.hint}
              </div>
            )
          )}
          {loadingBackups ? (
            <div className="bz-empty">Loading backups...</div>
          ) : backupFiles.length === 0 && safetyCopies.length === 0 ? (
            <div className="bz-empty">No backups found in the backup directory</div>
          ) : (
            <div className="bz-blist">{backupFiles.map(renderBackupRow)}</div>
          )}
        </div>

        {safetyCopies.length > 0 && (
          <div className="bz-card">
            <div className="bz-card-h"><h3>Safety copies (undo a restore)</h3><span className="bz-cnt">{safetyCopies.length}</span></div>
            <p className="bz-sub">Before every restore the database as it was is saved here. Restoring one of these puts that state back. They are not deleted automatically.</p>
            <div className="bz-blist">{safetyCopies.map(renderBackupRow)}</div>
          </div>
        )}

        {backupSettings?.encryption_available && (
          <BackupEncryptionCard backupSettings={backupSettings} onUpdated={onSettingsUpdated} />
        )}

        <AttachmentStorageCard />

        <div className="bz-card">
          <div className="bz-card-h"><h3>About backups</h3></div>
          <ul className="bz-bullets">
            <li>Backups include both SQLite (notes.db) and Milvus (milvus_lite.db) databases</li>
            <li>Restore replaces the database with a verified backup after saving the current one as a safety copy</li>
            <li>Backups are named with the date (YYYY-MM-DD format)</li>
            <li>Old backups are automatically cleaned up based on retention period</li>
            <li>The scheduler runs in the background and requires the application to be running</li>
          </ul>
        </div>

        {restoreTarget && (
          <RestoreBackupDialog
            backup={restoreTarget}
            keyConfigured={keyConfigured}
            onClose={() => setRestoreTarget(null)}
            onRestored={() => {
              setVerifyResults({});
              void onLoadAvailableBackups();
            }}
          />
        )}
        {showDirectoryPicker && (
          <DirectoryPicker currentPath={backupDirectory} onSelect={handleDirectorySelect} onClose={() => setShowDirectoryPicker(false)} />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SectionHeader title="Backup & Scheduler" description="Schedule automatic database backups, run one on demand and see the backups that exist." />

      {/* Backup Configuration */}
      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
        <h3 className="text-base font-semibold text-apple-gray-900 mb-4">Backup Configuration</h3>
        
        <div className="space-y-4">
          {/* Enable/Disable Backup */}
          <div className="flex items-center justify-between">
            <div>
              <label className="text-sm font-medium text-apple-gray-700">Automated Backups</label>
              <p className="text-xs text-apple-gray-500">Enable or disable scheduled daily backups</p>
            </div>
            <button
              onClick={() => setBackupEnabled(!backupEnabled)}
              className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                backupEnabled ? 'bg-apple-blue-600' : 'bg-apple-gray-300'
              }`}
            >
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                  backupEnabled ? 'translate-x-6' : 'translate-x-1'
                }`}
              />
            </button>
          </div>

          {/* Backup Directory */}
          <div>
            <label className="block text-sm font-medium text-apple-gray-700 mb-1">
              Backup Directory
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={backupDirectory}
                onChange={(e) => setBackupDirectory(e.target.value)}
                className="flex-1 px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                placeholder="backups"
              />
              <button
                onClick={() => setShowDirectoryPicker(true)}
                className="px-4 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200 transition-colors flex items-center gap-2"
              >
                <FolderOpen className="w-4 h-4" />
                Browse
              </button>
            </div>
            <p className="text-xs text-apple-gray-500 mt-1">
              Absolute or relative path. Subdirectories will be created automatically.
            </p>
          </div>

          {/* Backup Time */}
          <div>
            <label className="block text-sm font-medium text-apple-gray-700 mb-1">
              Backup Time (24-hour format)
            </label>
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-apple-gray-400" />
              <input
                type="time"
                value={backupTime}
                onChange={(e) => setBackupTime(e.target.value)}
                className="px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
              />
            </div>
            <p className="text-xs text-apple-gray-500 mt-1">
              Daily backup will run at this time
            </p>
          </div>

          {/* Retention Days */}
          <div>
            <label className="block text-sm font-medium text-apple-gray-700 mb-1">
              Retention Period (days)
            </label>
            <input
              type="number"
              min="1"
              max="365"
              value={retentionDays}
              onChange={(e) => setRetentionDays(parseInt(e.target.value) || 7)}
              className="w-32 px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
            />
            <p className="text-xs text-apple-gray-500 mt-1">
              Backups older than this will be automatically deleted
            </p>
          </div>

          {/* Last Backup Info */}
          {backupSettings?.last_backup_at && (
            <div className="p-3 bg-apple-gray-50 rounded-lg">
              <div className="text-xs text-apple-gray-500">Last Backup</div>
              <div className="text-sm font-medium text-apple-gray-900">
                {new Date(backupSettings.last_backup_at).toLocaleString()}
              </div>
            </div>
          )}

          {/* Save Button */}
          <div className="flex gap-2 pt-2">
            <button
              onClick={handleSave}
              className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors"
            >
              <Save className="w-4 h-4" />
              Save Settings
            </button>
          </div>
        </div>
      </div>

      {/* Manual Backup */}
      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
        <h3 className="text-base font-semibold text-apple-gray-900 mb-4">Manual Backup</h3>
        
        <div className="space-y-4">
          <p className="text-sm text-apple-gray-700">
            Run a backup immediately without waiting for the scheduled time.
          </p>
          
          <button
            onClick={onRunBackupNow}
            disabled={runningBackup}
            className={`flex items-center gap-2 px-4 py-2 text-sm font-medium rounded-lg transition-colors ${
              runningBackup
                ? 'bg-apple-gray-200 text-apple-gray-500 cursor-not-allowed'
                : 'bg-apple-blue-600 text-white hover:bg-apple-blue-700'
            }`}
          >
            {runningBackup ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                Running Backup...
              </>
            ) : (
              <>
                <Play className="w-4 h-4" />
                Run Backup Now
              </>
            )}
          </button>

          {/* Backup Result */}
          {backupResult && (
            <div className={`p-4 rounded-lg ${
              backupResult.success
                ? 'bg-success-light border border-success'
                : 'bg-error-light border border-error'
            }`}>
              <div className={`flex items-center gap-2 mb-2 ${
                backupResult.success ? 'text-success-dark' : 'text-error-dark'
              }`}>
                {backupResult.success ? (
                  <Check className="w-5 h-5" />
                ) : (
                  <AlertCircle className="w-5 h-5" />
                )}
                <span className="font-medium">{backupResult.message}</span>
              </div>
              {backupResult.success && (
                <div className="text-sm space-y-1 text-apple-gray-700">
                  {backupResult.sqlite_backup && (
                    <div>SQLite: {backupResult.sqlite_backup}</div>
                  )}
                  {backupResult.milvus_backup && (
                    <div>Milvus: {backupResult.milvus_backup}</div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Available Backups */}
      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-semibold text-apple-gray-900">Available Backups</h3>
          <button
            onClick={onLoadAvailableBackups}
            disabled={loadingBackups}
            className="text-sm text-apple-blue-600 hover:text-apple-blue-700 flex items-center gap-1"
          >
            <RefreshCw className={`w-4 h-4 ${loadingBackups ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {loadingBackups ? (
          <div className="text-center py-8 text-apple-gray-500">Loading backups...</div>
        ) : backupFiles.length === 0 && safetyCopies.length === 0 ? (
          <div className="text-center py-8 text-apple-gray-500">
            No backups found in the backup directory
          </div>
        ) : (
          <div className="space-y-2">
            {backupFiles.map(renderBackupRow)}
          </div>
        )}
      </div>

      {/* Safety copies saved before restores */}
      {safetyCopies.length > 0 && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
          <h3 className="text-base font-semibold text-apple-gray-900 mb-1">Safety copies (undo a restore)</h3>
          <p className="text-sm text-apple-gray-700 mb-4">
            Before every restore the database as it was is saved here. Restoring one of these puts that state back. They are not deleted automatically.
          </p>
          <div className="space-y-2">{safetyCopies.map(renderBackupRow)}</div>
        </div>
      )}

      {/* Encryption (feature flag "Encrypted backups") */}
      {backupSettings?.encryption_available && (
        <BackupEncryptionCard backupSettings={backupSettings} onUpdated={onSettingsUpdated} />
      )}

      <AttachmentStorageCard />

      {/* Backup Information */}
      <div className="bg-apple-blue-50 border border-apple-blue-200 rounded-lg p-4">
        <div className="flex gap-3">
          <AlertCircle className="w-5 h-5 text-apple-blue-600 flex-shrink-0 mt-0.5" />
          <div className="text-sm text-apple-blue-900">
            <p className="font-medium mb-1">About Backups</p>
            <ul className="list-disc list-inside space-y-1 text-apple-blue-800">
              <li>Backups include both SQLite (notes.db) and Milvus (milvus_lite.db) databases</li>
              <li>Restore replaces the database with a verified backup after saving the current one as a safety copy</li>
              <li>Backups are named with the date (YYYY-MM-DD format)</li>
              <li>Old backups are automatically cleaned up based on retention period</li>
              <li>The scheduler runs in the background and requires the application to be running</li>
            </ul>
          </div>
        </div>
      </div>

      {restoreTarget && (
        <RestoreBackupDialog
          backup={restoreTarget}
          keyConfigured={keyConfigured}
          onClose={() => setRestoreTarget(null)}
          onRestored={() => {
            setVerifyResults({});
            void onLoadAvailableBackups();
          }}
        />
      )}

      {/* Directory Picker Modal */}
      {showDirectoryPicker && (
        <DirectoryPicker
          currentPath={backupDirectory}
          onSelect={handleDirectorySelect}
          onClose={() => setShowDirectoryPicker(false)}
        />
      )}
    </div>
  );
}