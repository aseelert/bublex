import { useState, useEffect, useRef } from 'react';
import { getBackupFolderStatus, type BackupFolderStatus } from '../../../services/api/backup.api';
import { 
  Save, RefreshCw, Play, Check, AlertCircle, 
  FolderOpen, Database, FileText, Calendar, Lock, RotateCcw, ShieldCheck 
} from 'lucide-react';
import type { BackupSettings, BackupRunResponse, BackupFileInfo, BackupVerifyResponse } from '../../../types';
import { DirectoryPicker } from '../../common/DirectoryPicker';
import { SectionHeader } from './SectionHeader';
import { BackupEncryptionCard } from './BackupEncryptionCard';
import { AttachmentStorageCard } from './AttachmentStorageCard';
import { RestoreBackupDialog } from './RestoreBackupDialog';
import { verifyBackup } from '../../../services/api/backup.api';
import { getErrorMessage } from '../../../utils/errorHandler';
import { MAX_RETENTION_DAYS, canRestore, integrityBadge, parseRetention, splitBackups } from '../../../utils/backups/backupStatus';
import { FoldGroup, ShowMore, useFoldState } from './LongList';
import { groupByMonth, monthLabel, pageInfo } from '../../../utils/settings/longLists';
import AiBubbles from '../../common/AiBubbles';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

/** Backups shown before "Show all". */
const LATEST = 5;
/** Files per month before "Show more" (a daily backup writes up to three files). */
const PER_MONTH = 15;

/**
 * A list of backup files: the latest five, then "Show all N" lists every file grouped by month (newest
 * month open, the fold state is remembered). Retention can keep a year of daily backups plus safety copies.
 */
function BackupFileList({ items, listKey, noun, renderRow }: { items: BackupFileInfo[]; listKey: string; noun: string; renderRow: (b: BackupFileInfo) => JSX.Element }) {
  const [showAll, setShowAll] = useState(false);
  const [shown, setShown] = useState<Record<string, number>>({});
  const fold = useFoldState(`backup-${listKey}`, { openFirst: 1 });
  if (items.length <= LATEST) return <div className="bz-blist">{items.map(renderRow)}</div>;
  if (!showAll) {
    return (
      <>
        <div className="bz-blist">{items.slice(0, LATEST).map(renderRow)}</div>
        <div className="bx-ll-more" data-testid={`${listKey}-show-all`}>
          <button type="button" onClick={() => setShowAll(true)}>Show all {items.length} {noun}</button>
        </div>
      </>
    );
  }
  const months = groupByMonth(items, (b) => b.created_at);
  return (
    <div className="bx-ll-months" data-testid={`${listKey}-months`}>
      {months.map(([key, list], i) => {
        const page = pageInfo(list.length, shown[key] ?? PER_MONTH, PER_MONTH);
        return (
          <FoldGroup
            key={key}
            id={`${listKey}-m-${key}`}
            flat
            open={fold.isOpen(key, i)}
            onToggle={(o) => fold.setOpen(key, o)}
            title={monthLabel(key)}
            count={list.length}
          >
            <div className="bz-blist">{list.slice(0, page.visible).map(renderRow)}</div>
            <ShowMore
              rest={page.rest}
              next={page.next}
              noun={page.next === 1 ? 'file' : 'files'}
              onMore={() => setShown((s) => ({ ...s, [key]: page.visible + PER_MONTH }))}
              onAll={() => setShown((s) => ({ ...s, [key]: list.length }))}
            />
          </FoldGroup>
        );
      })}
      <div className="bx-ll-more">
        <button type="button" onClick={() => setShowAll(false)}>Show only the latest {LATEST}</button>
      </div>
    </div>
  );
}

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
  }) => Promise<BackupSettings | null>;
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
  const [backupEnabled, setBackupEnabled] = useState(backupSettings?.backup_enabled ?? true);
  const [backupDirectory, setBackupDirectory] = useState(backupSettings?.backup_directory ?? 'backups');
  const [backupTime, setBackupTime] = useState(backupSettings?.backup_time ?? '02:00');
  // kept as text while typing, so the field can be empty for a moment
  const [retentionText, setRetentionText] = useState(String(backupSettings?.retention_days ?? 7));
  const retentionDays = parseRetention(retentionText, backupSettings?.retention_days);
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

  const showSaved = (saved: BackupSettings) => {
    setBackupEnabled(saved.backup_enabled);
    setBackupDirectory(saved.backup_directory);
    setBackupTime(saved.backup_time);
    setRetentionText(String(saved.retention_days));
  };

  // The settings are loaded again after a backup: a field with an unsaved change keeps it
  const loaded = useRef(backupSettings);
  useEffect(() => {
    const before = loaded.current;
    loaded.current = backupSettings;
    if (!backupSettings) return;
    if (!before) { showSaved(backupSettings); return; }
    if (backupEnabled === before.backup_enabled) setBackupEnabled(backupSettings.backup_enabled);
    if (backupDirectory === before.backup_directory) setBackupDirectory(backupSettings.backup_directory);
    if (backupTime === before.backup_time) setBackupTime(backupSettings.backup_time);
    if (retentionText === String(before.retention_days)) setRetentionText(String(backupSettings.retention_days));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backupSettings]);

  useUnsavedInput(!!backupSettings && (backupEnabled !== backupSettings.backup_enabled || backupDirectory !== backupSettings.backup_directory
    || backupTime !== backupSettings.backup_time || retentionText !== String(backupSettings.retention_days)));

  const handleSave = async () => {
    if (retentionDays === null) return;
    const saved = await onSaveSettings({
      backupEnabled,
      backupDirectory,
      backupTime,
      retentionDays,
    });
    if (saved) showSaved(saved);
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

  const savedEnabled = backupSettings?.backup_enabled ?? backupEnabled;  // the badge shows what is saved, not what is typed
  const lastBackup = backupSettings?.last_backup_at ? new Date(backupSettings.last_backup_at) : null;
  return (
    <div className="bz-backup space-y-5">
      <SectionHeader
        title="Backup & Scheduler"
        description="Schedule automatic database backups, run one on demand and see the backups that exist."
        badge={<span className={`bz-status ${savedEnabled ? '' : 'bz-status-off'}`}>● {savedEnabled ? `Daily at ${backupSettings?.backup_time ?? backupTime}` : 'Automatic backups off'}</span>}
      />

      <div className="bz-ai-board">
        <div className="bz-card">
          <div className="bz-card-h"><h3 id="sc-backup-schedule">Schedule</h3></div>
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
            <div className="bz-tx"><b>Retention</b><small>Backups older than this many days are deleted</small>{retentionDays === null && <small id="backup-retention-error" role="alert" className="text-error-dark">Enter a whole number from 1 to {MAX_RETENTION_DAYS}.</small>}</div>
            <div className="bz-ctl">
              <input type="number" min="1" max="365" value={retentionText} onChange={(e) => setRetentionText(e.target.value)} aria-invalid={retentionDays === null} aria-describedby={retentionDays === null ? 'backup-retention-error' : undefined} aria-label="Retention period in days" className="bz-num" />
            </div>
          </div>
          <div className="bz-srow bz-srow-col">
            <div className="bz-tx"><b>Backup directory</b><small>Absolute or relative path. Subdirectories are created automatically.</small></div>
            <div className="bz-ctl">
              <input type="text" value={backupDirectory} onChange={(e) => setBackupDirectory(e.target.value)} placeholder="backups" data-suggest aria-label="Backup directory" />
              <button type="button" onClick={() => setShowDirectoryPicker(true)} className="bz-pill"><FolderOpen className="w-3.5 h-3.5" /> Browse</button>
            </div>
          </div>
          <div className="bz-actions bz-actions-end">
            <button type="button" onClick={handleSave} disabled={retentionDays === null} className="bz-pill bz-pill-pri"><Save className="w-3.5 h-3.5" /> Save settings</button>
          </div>
        </div>

        <div className="bz-card">
          <div className="bz-card-h"><h3 id="sc-backup-now">Back up now</h3></div>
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
              <small>{backupSettings?.retention_days ?? 7} day retention</small>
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
          <h3 id="sc-available-backups">Available backups</h3>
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
          <AiBubbles variant="field" label="Loading backups" />
        ) : backupFiles.length === 0 && safetyCopies.length === 0 ? (
          <div className="bz-empty">No backups found in the backup directory</div>
        ) : (
          <BackupFileList items={backupFiles} listKey="backups" noun="backups" renderRow={renderBackupRow} />
        )}
      </div>

      {safetyCopies.length > 0 && (
        <div className="bz-card">
          <div className="bz-card-h"><h3 id="sc-safety-copies">Safety copies (undo a restore)</h3><span className="bz-cnt">{safetyCopies.length}</span></div>
          <p className="bz-sub">Before every restore the database as it was is saved here. Restoring one of these puts that state back. They are not deleted automatically.</p>
          <BackupFileList items={safetyCopies} listKey="safety" noun="safety copies" renderRow={renderBackupRow} />
        </div>
      )}

      {backupSettings && (backupSettings.encryption_available || backupSettings.encrypt_backups) && (
        <BackupEncryptionCard backupSettings={backupSettings} onUpdated={onSettingsUpdated} />
      )}

      <AttachmentStorageCard />

      <div className="bz-card">
        <div className="bz-card-h"><h3 id="sc-about-backups">About backups</h3></div>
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