import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArchiveRestore, Database, FlaskConical, Lock, Upload, X } from 'lucide-react';
import { getBackupFolderStatus, getStarters, listAvailableBackups, loadStarter, restoreListedBackup, restoreUploadedBackup } from '../../services/api';
import type { BackupFolderStatus } from '../../services/api/backup.api';
import AiBubbles from './AiBubbles';
import { formatBytes } from '../../utils/updates/updateApply';
import type { BackupFileInfo, StarterListing, StarterTemplate } from '../../types';
import type { RestoreChoice } from '../../utils/starter/starter';
import { STARTER_DISMISSED_KEY, describeCounts, looksEncrypted, needsPassword, passwordReady, restorableBackups, restoreErrorText, restoreReady, shouldOfferStarter } from '../../utils/starter/starter';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { appStorage } from '../../utils/storage';
import { getErrorMessage } from '../../utils/errorHandler';
import { useFocusTrap } from '../../hooks/useFocusTrap';

const readDismissed = (): boolean => {
  try {
    return appStorage.getItem(STARTER_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
};

/** First start: an empty Bublex offers the Example data. Asked again with ?starter=1. */
function StarterDataDialog() {
  const location = useLocation();
  const requested = new URLSearchParams(location.search).get('starter') === '1';
  const [listing, setListing] = useState<StarterListing | null>(null);
  const [closed, setClosed] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A protected template (none ships today) first asks for its password.
  const [asking, setAsking] = useState<StarterTemplate | null>(null);
  const [password, setPassword] = useState('');

  // "Restore an existing database": backups of the backup folder, a file from disk, a passphrase for encrypted ones.
  const [restoring, setRestoring] = useState(false);
  const [backups, setBackups] = useState<BackupFileInfo[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [folder, setFolder] = useState<BackupFolderStatus | null>(null);
  const [choice, setChoice] = useState<RestoreChoice | null>(null);
  const [restorePass, setRestorePass] = useState('');
  const [restoreBusy, setRestoreBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const openRestore = () => {
    setRestoring(true);
    setError(null);
    if (backups === null) {
      setListError(null);
      listAvailableBackups().then((l) => setBackups(restorableBackups(l))).catch((e) => setListError(getErrorMessage(e)));
      getBackupFolderStatus().then(setFolder).catch(() => undefined);
    }
  };

  const runRestore = async () => {
    if (!choice || !restoreReady(choice, restorePass)) return;
    setRestoreBusy(true);
    setError(null);
    try {
      const secret = choice.encrypted ? restorePass : undefined;
      if (choice.kind === 'listed') await restoreListedBackup(choice.filename, secret);
      else await restoreUploadedBackup(choice.file, secret);
      window.location.assign('/');
    } catch (e) {
      setError(restoreErrorText(e));
      setRestoreBusy(false);
    }
  };

  useEffect(() => {
    let alive = true;
    getStarters().then((l) => alive && setListing(l)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const shown = !closed && shouldOfferStarter(listing, readDismissed(), requested);
  // Esc closes for now without remembering it ("Skip" is what remembers). Not shown: Esc belongs to the other windows.
  useEscapeClose(() => setClosed(true), shown && !loading && !restoreBusy);
  const boxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(boxRef, shown);
  if (!shown) return null;

  const dismiss = () => {
    try {
      appStorage.setItem(STARTER_DISMISSED_KEY, '1');
    } catch {
      /* private window: the dialog may show again, nothing is lost */
    }
    setClosed(true);
  };

  const choose = (template: StarterTemplate) => {
    if (needsPassword(template)) {
      setAsking(template);
      setPassword('');
      setError(null);
    } else {
      void load(template);
    }
  };

  const load = async (template: StarterTemplate, secret?: string) => {
    setLoading(template.id);
    setError(null);
    try {
      await loadStarter(template.id, secret);
      window.location.assign('/');
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof detail === 'string' ? detail : 'The starter database could not be loaded. Nothing was changed.');
      setLoading(null);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Start with data">
      <div ref={boxRef} role="presentation" className="modal-content max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 mb-2">
          <h2 className="text-xl font-semibold text-apple-gray-900">Welcome to Bublex</h2>
          <button onClick={dismiss} className="p-1.5 hover:bg-apple-gray-100 rounded-lg" aria-label="Start empty" disabled={loading !== null || restoreBusy}>
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>
        <p className="text-sm text-apple-gray-600 mb-4">
          This installation is empty. You can start with ready-made data, restore a backup you already have, or start with nothing. Loading and restoring are possible only now, while there is no data of your own.
        </p>
        {error && <div className="mb-3 p-2 bg-error-light border border-error rounded-md text-xs text-error-dark">{error}</div>}
        <div className="grid gap-3 sm:grid-cols-2">
          {listing!.templates.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => choose(t)}
              disabled={loading !== null || restoreBusy}
              className="text-left rounded-xl border border-apple-gray-200 p-4 hover:border-primary hover:bg-apple-gray-50 transition-colors disabled:opacity-60"
              data-testid={`starter-${t.id}`}
            >
              <div className="flex items-center gap-2 font-semibold text-apple-gray-900">
                <FlaskConical className="w-4 h-4 text-primary" />
                {t.name}
                {needsPassword(t) && <><Lock className="w-3.5 h-3.5 text-apple-gray-500" aria-hidden="true" /><span className="sr-only">Password protected</span></>}
              </div>
              <p className="text-xs text-apple-gray-600 mt-1.5">{t.description}</p>
              <p className="text-[11px] text-apple-gray-500 mt-2">{loading === t.id ? 'Loading…' : needsPassword(t) ? `Password protected · ${describeCounts(t)}` : describeCounts(t)}</p>
            </button>
          ))}
          <button
            type="button"
            onClick={openRestore}
            disabled={loading !== null || restoreBusy}
            aria-expanded={restoring}
            className={`text-left rounded-xl border p-4 hover:border-primary hover:bg-apple-gray-50 transition-colors disabled:opacity-60 sm:col-span-2 ${restoring ? 'border-primary' : 'border-apple-gray-200'}`}
            data-testid="starter-restore"
          >
            <div className="flex items-center gap-2 font-semibold text-apple-gray-900">
              <ArchiveRestore className="w-4 h-4 text-primary" />
              Restore an existing database
            </div>
            <p className="text-xs text-apple-gray-600 mt-1.5">Moving to a new computer or reinstalling? Bring back a Bublex backup, from the backup folder or from a file on disk.</p>
          </button>
        </div>
        {restoring && (
          <div className="mt-4 rounded-xl border border-apple-gray-200 p-3 space-y-3" data-testid="restore-panel">
            {restoreBusy ? (
              <AiBubbles variant="field" label="Restoring the database. This can take a minute, please wait." />
            ) : (
              <>
                {folder?.hint && folder.exists && !folder.readable && (
                  <div className="p-2 bg-warning-light border border-warning rounded-md text-xs text-apple-gray-800">{folder.hint}</div>
                )}
                <div>
                  <div className="text-xs font-medium text-apple-gray-700 mb-1.5">Backups in the backup folder</div>
                  {listError ? (
                    <p role="alert" className="text-xs text-error-dark">The backups could not be listed: {listError} You can choose a backup file below.</p>
                  ) : backups === null ? (
                    <AiBubbles variant="field" label="Looking for backups…" />
                  ) : backups.length === 0 ? (
                    <p className="text-xs text-apple-gray-500">No backups found{folder?.path ? ` in ${folder.path}` : ''}. Choose a backup file below.</p>
                  ) : (
                    <ul className="max-h-44 overflow-y-auto divide-y divide-apple-gray-100 rounded-lg border border-apple-gray-200" role="listbox" aria-label="Backups">
                      {backups.map((b) => {
                        const selected = choice?.kind === 'listed' && choice.filename === b.filename;
                        return (
                          <li key={b.filename}>
                            <button
                              type="button"
                              role="option"
                              aria-selected={selected}
                              onClick={() => { setChoice({ kind: 'listed', filename: b.filename, encrypted: !!b.encrypted }); setRestorePass(''); setError(null); }}
                              className={`w-full flex items-center justify-between gap-3 px-3 py-2 text-left text-xs hover:bg-apple-gray-50 ${selected ? 'bg-primary/10' : ''}`}
                            >
                              <span className="min-w-0 truncate font-medium text-apple-gray-900">{b.filename}</span>
                              <span className="shrink-0 inline-flex items-center gap-2 text-apple-gray-500">
                                {b.encrypted && <><Lock className="w-3 h-3" aria-hidden="true" /><span className="sr-only">Encrypted</span></>}
                                {new Date(b.created_at).toLocaleDateString('de-DE')} · {b.size_formatted || formatBytes(b.size_bytes)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".db,.enc,application/octet-stream"
                    className="sr-only"
                    data-testid="restore-file"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) { setChoice({ kind: 'upload', file: f, encrypted: looksEncrypted(f.name) }); setRestorePass(''); setError(null); }
                      e.target.value = '';
                    }}
                  />
                  <button type="button" onClick={() => fileInput.current?.click()} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300">
                    <Upload className="w-3.5 h-3.5" /> Choose a backup file
                  </button>
                  {choice?.kind === 'upload' && <span className="text-xs text-apple-gray-600 truncate min-w-0">{choice.file.name} · {formatBytes(choice.file.size)}</span>}
                </div>
                {choice?.encrypted && (
                  <div>
                    <label className="block text-xs font-medium text-apple-gray-700 mb-1" htmlFor="restore-passphrase">Passphrase of this encrypted backup</label>
                    <input
                      id="restore-passphrase"
                      type="password"
                      autoComplete="off"
                      autoFocus
                      className="input text-sm"
                      value={restorePass}
                      onChange={(e) => setRestorePass(e.target.value)}
                      data-testid="restore-passphrase"
                    />
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => { setRestoring(false); setChoice(null); setRestorePass(''); setError(null); }} className="px-3 py-1.5 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300">
                    Cancel
                  </button>
                  <button type="button" onClick={() => void runRestore()} disabled={!restoreReady(choice, restorePass)} className="px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-md hover:bg-primary-hover disabled:opacity-50" data-testid="restore-go">
                    Restore this database
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {asking && (
          <form
            className="mt-4 rounded-xl border border-apple-gray-200 p-3 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (passwordReady(password)) void load(asking, password);
            }}
          >
            <label className="block text-xs font-medium text-apple-gray-700" htmlFor="starter-password">
              Password for {asking.name}
            </label>
            <input
              id="starter-password"
              type="password"
              autoFocus
              autoComplete="off"
              className="input text-sm"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="The password you were given"
              data-testid="starter-password"
            />
            <p className="text-[11px] text-apple-gray-500">This starter database is password protected. Enter the password you were given.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setAsking(null); setPassword(''); setError(null); }} disabled={loading !== null} className="px-3 py-1.5 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 disabled:opacity-50">
                Cancel
              </button>
              <button type="submit" disabled={loading !== null || !passwordReady(password)} className="px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-md hover:bg-primary-hover disabled:opacity-50">
                {loading ? 'Loading…' : `Load ${asking.name}`}
              </button>
            </div>
          </form>
        )}
        <div className="flex justify-between items-center mt-4">
          <span className="inline-flex items-center gap-1 text-[11px] text-apple-gray-500">
            <Database className="w-3 h-3" /> A safety copy of the empty database is kept.
          </span>
          <button onClick={dismiss} disabled={loading !== null || restoreBusy} className="px-3 py-1.5 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 disabled:opacity-50">
            Start empty
          </button>
        </div>
      </div>
    </div>
  );
}

export default StarterDataDialog;
