import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Archive, Database, FolderOpen, HardDrive, Unplug } from 'lucide-react';
import { applySetup, checkSetupFolders, getSetup, retryMissingFolder } from '../../services/api';
import type { BackupFolderCheck, DataFolderCheck, SetupStatus } from '../../services/api/setup.api';
import { existingText, fixedReason, isInside, setupChoice, setupReady, shownBackupFolder, type SetupForm } from '../../utils/onboarding/setup';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { getErrorMessage } from '../../utils/errorHandler';
import { formatBytes } from '../../utils/updates/updateApply';
import AiBubbles from './AiBubbles';
import { DirectoryPicker } from './DirectoryPicker';
import StarterDataDialog from './StarterDataDialog';

const CHECK_DELAY_MS = 300;

/** First start: where the data and the backups go, then the offer of Example data or a restore. */
export default function FirstStart() {
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [asked, setAsked] = useState(false);

  useEffect(() => {
    let alive = true;
    getSetup().then((s) => alive && setStatus(s)).catch(() => undefined).finally(() => alive && setAsked(true));
    return () => { alive = false; };
  }, []);

  if (!asked) return null;
  return status?.needed ? <SetupDialog status={status} /> : <StarterDataDialog />;
}

function FolderField({ id, label, value, onChange, onBrowse, disabled }: {
  id: string; label: string; value: string; onChange: (v: string) => void; onBrowse: () => void; disabled: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      <input id={id} type="text" className="input text-sm flex-1 min-w-0" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} title={value} spellCheck={false} disabled={disabled} data-testid={id} />
      <button type="button" onClick={onBrowse} disabled={disabled} aria-label={`Browse for the ${label.toLowerCase()}`} className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 disabled:opacity-50">
        <FolderOpen className="w-3.5 h-3.5" /> Browse
      </button>
    </div>
  );
}

const Problem = ({ children }: { children: React.ReactNode }) => (
  <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-error-dark"><AlertCircle className="w-3.5 h-3.5 mt-px shrink-0" /> <span className="min-w-0 break-words">{children}</span></p>
);
const Notice = ({ children }: { children: React.ReactNode }) => (
  <p className="mt-2 p-2 bg-warning-light border border-warning rounded-md text-xs text-apple-gray-800">{children}</p>
);

function SetupDialog({ status }: { status: SetupStatus }) {
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box);
  const missing = status.missing_folder;
  const fixed = status.data.fixed_by;
  const [form, setForm] = useState<SetupForm>({ dataFolder: status.data.folder, backupEnabled: status.backups.enabled, backupFolder: null });
  const [data, setData] = useState<DataFolderCheck | null>(null);
  const [backup, setBackup] = useState<BackupFolderCheck | null>(null);
  const [picking, setPicking] = useState<'data' | 'backup' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setData(null);
    setBackup(null);
    const timer = setTimeout(() => {
      checkSetupFolders({ ...(fixed ? {} : { data_folder: form.dataFolder }), ...(form.backupFolder !== null ? { backup_folder: form.backupFolder } : {}) })
        .then((r) => { if (alive) { setData(r.data); setBackup(r.backup); } })
        .catch((e) => alive && setError(getErrorMessage(e)));
    }, CHECK_DELAY_MS);
    return () => { alive = false; clearTimeout(timer); };
  }, [form.dataFolder, form.backupFolder, fixed]);

  const change = (next: Partial<SetupForm>) => { setError(null); setForm((f) => ({ ...f, ...next })); };
  const backupFolder = shownBackupFolder(form, status, data);
  const dataFolder = data?.folder ?? status.data.folder;

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setError(null);
    try {
      const problem = await work();
      if (problem === null) { window.location.assign('/'); return; }
      setError(problem);
    } catch (e) {
      setError(getErrorMessage(e));
    }
    setBusy(false);
  };
  const save = () => run(async () => { await applySetup(setupChoice(form, status, data)); return null; });
  const retry = () => run(async () => ((await retryMissingFolder()).found ? null : 'The folder is still not there.'));

  return (
    // Above the dock (z-index): nothing may be added to a database that is about to change.
    <div className="modal-backdrop" style={{ zIndex: 400 }} role="dialog" aria-modal="true" aria-labelledby="setup-title" data-testid="first-start-setup">
      <div ref={box} className="modal-content max-w-2xl">
        <h2 id="setup-title" className="text-xl font-semibold text-apple-gray-900 mb-2">{missing ? 'Your data folder was not found' : 'Welcome to Bublex'}</h2>
        {missing ? (
          <div className="mb-4 text-sm text-apple-gray-600 space-y-3">
            <p className="flex items-start gap-2"><Unplug className="w-4 h-4 mt-0.5 shrink-0 text-warning" /><span className="min-w-0 break-words">Your notes are in <b className="text-apple-gray-900">{missing}</b>, and this folder is not there right now. Is it on a drive that is not connected?</span></p>
            <button type="button" onClick={() => void retry()} disabled={busy} autoFocus className="px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-md hover:bg-primary-hover disabled:opacity-50">Try again</button>
            <p>If you moved the folder, choose its new place. An empty folder starts a new database; the old one is not changed.</p>
          </div>
        ) : (
          <p className="text-sm text-apple-gray-600 mb-4">Your notes stay on the computer that runs Bublex.{!fixed && ' Choose where, or keep the suggestion.'}</p>
        )}

        <section className="rounded-xl border border-apple-gray-200 p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-apple-gray-900 mb-2"><Database className="w-4 h-4 text-primary" /> Where to keep your data</h3>
          {fixed ? (
            <>
              <p className="text-sm text-apple-gray-900 break-words" data-testid="setup-fixed-folder">{status.data.folder}</p>
              <p className="mt-1 text-xs text-apple-gray-600">{fixedReason(fixed)}</p>
            </>
          ) : (
            <>
              <FolderField id="setup-data-folder" label="Data folder" value={form.dataFolder} onChange={(v) => change({ dataFolder: v })} onBrowse={() => setPicking('data')} disabled={busy} />
              {data?.error ? <Problem>{data.error}</Problem> : data?.existing ? (
                <p className="mt-2 p-2 bg-info-light rounded-md text-xs text-info-dark" data-testid="setup-existing">{existingText(data.existing)}</p>
              ) : (
                <p className="mt-2 text-xs text-apple-gray-600 break-words" data-testid="setup-database">
                  Database file: {data?.database ?? '…'}{data?.free_bytes != null && ` · ${formatBytes(data.free_bytes)} free`}
                </p>
              )}
              {data?.warning && !data.error && <Notice>{data.warning}</Notice>}
              {form.dataFolder !== status.data.default_folder && (
                <button type="button" onClick={() => change({ dataFolder: status.data.default_folder })} disabled={busy} className="mt-2 text-xs font-medium text-primary hover:underline">Use the suggested folder</button>
              )}
            </>
          )}
        </section>

        {!data?.existing && (
          <section className="mt-3 rounded-xl border border-apple-gray-200 p-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-apple-gray-900"><Archive className="w-4 h-4 text-primary" /> Daily backup</h3>
              <button type="button" role="switch" aria-checked={form.backupEnabled} aria-label="Daily backup" disabled={busy} onClick={() => change({ backupEnabled: !form.backupEnabled })} data-testid="setup-backup-switch"
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${form.backupEnabled ? 'bg-apple-blue-600' : 'bg-apple-gray-300'}`}>
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${form.backupEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
              </button>
            </div>
            {form.backupEnabled ? (
              <>
                <p className="mt-1 mb-2 text-xs text-apple-gray-600">Every night at {status.backups.time} while Bublex runs. Backups are kept for {status.backups.retention_days} days.</p>
                <FolderField id="setup-backup-folder" label="Backup folder" value={backupFolder} onChange={(v) => change({ backupFolder: v })} onBrowse={() => setPicking('backup')} disabled={busy} />
                {backup?.error && <Problem>{backup.error}</Problem>}
                {fixed !== 'container' && isInside(backupFolder, dataFolder) && (
                  <p className="mt-2 flex items-start gap-1.5 text-xs text-apple-gray-600"><HardDrive className="w-3.5 h-3.5 mt-px shrink-0" /> This is next to your data. A folder on another drive or in a synced folder also helps when this disk breaks.</p>
                )}
              </>
            ) : (
              <p className="mt-1 text-xs text-apple-gray-600">No backups are made. You can switch them on later in Settings, Backup.</p>
            )}
          </section>
        )}

        {error && <div role="alert" className="mt-3 p-2 bg-error-light border border-error rounded-md text-xs text-error-dark break-words">{error}</div>}
        <div className="flex justify-between items-center gap-3 mt-4">
          <span className="text-xs text-apple-gray-600">{fixed || missing ? '' : 'The data folder can only be chosen now, while Bublex is empty.'}</span>
          <button type="button" onClick={() => void save()} disabled={busy || !setupReady(form, status, data, backup)} autoFocus={!missing} data-testid="setup-continue"
            className="shrink-0 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-primary text-white rounded-md hover:bg-primary-hover disabled:opacity-50">
            {busy && <AiBubbles variant="dots" label="Working" />}{data?.existing ? 'Use this database' : missing ? 'Use this folder' : 'Continue'}
          </button>
        </div>
      </div>
      {picking && (
        <DirectoryPicker
          title={picking === 'data' ? 'Choose the data folder' : 'Choose the backup folder'}
          showFiles={picking === 'backup'}
          currentPath={(picking === 'data' ? data?.browse_from : backup?.browse_from ?? data?.browse_from) ?? status.data.folder}
          onSelect={(path) => change(picking === 'data' ? { dataFolder: path } : { backupFolder: path })}
          onClose={() => setPicking(null)}
        />
      )}
    </div>
  );
}
