/**
 * Email Capture Settings Section
 * ==============================
 *
 * Turn an .eml file or pasted e-mail text into a note of type "email": pick or drop a file (or paste
 * the text), look at the preview (headers, attachments, duplicate warning, suggested contacts), choose
 * the account and import. Contacts are only assigned when ticked here; nothing is created for you.
 * Below: the optional folder watcher (folder, account, on/off, Run now, summary of the last run).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileUp, FolderOpen, Mail, Play, RefreshCw } from 'lucide-react';
import { SectionHeader } from './SectionHeader';
import { describeAttachment, describeWatcherRun, isEmlFile } from './emailCaptureUtils';
import { parseServerDate } from '../../activities/activityUtils';
import {
  getEmailCaptureStatus,
  importEmail,
  previewEmail,
  runEmailWatcherNow,
  updateEmailCaptureSettings,
  setFeatureFlag,
} from '../../../services/api';
import type { Account, EmailCaptureStatus, EmailImportResult, EmailPreview } from '../../../types';
import BxSelect from '../../common/BxSelect';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

interface EmailCaptureSectionProps {
  accounts: Account[];
  onMessage: (message: { type: 'success' | 'error'; text: string }) => void;
}

const errorText = (error: unknown, fallback: string) => {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
};

const card = 'bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5';
const input = 'w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 bg-surface';
const primary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-apple-blue-600' : 'bg-apple-gray-300'}`}
    >
      <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}`} />
    </button>
  );
}

export function EmailCaptureSection({ accounts, onMessage }: EmailCaptureSectionProps) {
  const [status, setStatus] = useState<EmailCaptureStatus | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [rawText, setRawText] = useState('');
  useUnsavedInput(!!rawText.trim());
  const [preview, setPreview] = useState<EmailPreview | null>(null);
  const [result, setResult] = useState<EmailImportResult | null>(null);
  const [accountId, setAccountId] = useState<number | ''>('');
  const [customerIds, setCustomerIds] = useState<number[]>([]);
  const [personIds, setPersonIds] = useState<number[]>([]);
  const [isSensitive, setIsSensitive] = useState(false);
  const [includeAttachments, setIncludeAttachments] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState<'preview' | 'import' | 'save' | 'run' | 'flag' | null>(null);
  const [folderInput, setFolderInput] = useState('');
  useUnsavedInput(!!status && folderInput !== (status.watch_folder ?? ''));
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const loaded = await getEmailCaptureStatus();
      setStatus(loaded);
      setFolderInput(loaded.watch_folder ?? '');
    } catch (error) {
      console.error('Failed to load email capture settings:', error);
      onMessage({ type: 'error', text: 'Failed to load the email capture settings.' });
    }
  }, [onMessage]);

  useEffect(() => {
    load();
  }, [load]);

  const reset = () => {
    setFile(null);
    setRawText('');
    setPreview(null);
    setCustomerIds([]);
    setPersonIds([]);
  };

  const runPreview = async (input: { file?: File | null; rawText?: string }) => {
    setBusy('preview');
    setResult(null);
    try {
      const loaded = await previewEmail(input);
      setPreview(loaded);
      setCustomerIds(loaded.suggestions.customers.map((c) => c.id));
      setPersonIds(loaded.suggestions.people.map((p) => p.id));
      if (accountId === '' && loaded.suggestions.account_ids.length === 1) setAccountId(loaded.suggestions.account_ids[0]);
    } catch (error) {
      setPreview(null);
      onMessage({ type: 'error', text: errorText(error, 'The e-mail could not be read.') });
    } finally {
      setBusy(null);
    }
  };

  const pickFile = (picked: File | undefined | null) => {
    if (!picked) return;
    if (!isEmlFile(picked.name)) {
      onMessage({ type: 'error', text: 'Please choose an .eml file, or paste the e-mail text below.' });
      return;
    }
    setFile(picked);
    setRawText('');
    runPreview({ file: picked });
  };

  const doImport = async (allowDuplicate = false) => {
    setBusy('import');
    try {
      const imported = await importEmail(
        { file, rawText },
        { accountId: accountId === '' ? null : accountId, customerIds, personIds, isSensitive, includeAttachments, allowDuplicate },
      );
      setResult(imported);
      if (imported.created) {
        onMessage({ type: 'success', text: `Created the e-mail note "${imported.note.title}".` });
        reset();
      } else {
        setPreview((p) => (p ? { ...p, duplicate: { note_id: imported.note.note_id, title: imported.note.title, account_id: imported.note.account_id } } : p));
      }
    } catch (error) {
      onMessage({ type: 'error', text: errorText(error, 'The e-mail could not be imported.') });
    } finally {
      setBusy(null);
    }
  };

  const toggle = (ids: number[], setIds: (ids: number[]) => void, id: number) =>
    setIds(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);

  const saveSettings = async (update: Parameters<typeof updateEmailCaptureSettings>[0]) => {
    setBusy('save');
    try {
      const saved = await updateEmailCaptureSettings(update);
      setStatus(saved);
      setFolderInput(saved.watch_folder ?? '');
    } catch (error) {
      onMessage({ type: 'error', text: errorText(error, 'Failed to save the email capture settings.') });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const toggleWatcher = async () => {
    if (!status) return;
    setBusy('flag');
    try {
      await setFeatureFlag('email_watcher', !status.watcher_enabled);
      await load();
    } catch {
      onMessage({ type: 'error', text: 'Failed to change the folder watcher.' });
    } finally {
      setBusy(null);
    }
  };

  const runNow = async () => {
    setBusy('run');
    try {
      const run = await runEmailWatcherNow();
      onMessage({ type: run.ran ? 'success' : 'error', text: describeWatcherRun(run) });
      await load();
    } catch (error) {
      onMessage({ type: 'error', text: errorText(error, 'Failed to run the folder watcher.') });
    } finally {
      setBusy(null);
    }
  };

  if (!status) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Email capture" description="Turn an e-mail into a note." />
        <RefreshCw className="w-5 h-5 animate-spin text-apple-gray-400" />
      </div>
    );
  }

  if (!status.capture_enabled) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Email capture" description="Turn an e-mail into a note." />
        <p className="text-sm text-apple-gray-600">Email capture is switched off. An admin can switch it on in Settings → Admin → Features.</p>
      </div>
    );
  }

  const canPreview = !!file || rawText.trim().length > 0;
  const summary = status.last_run_summary;
  const accountName = (id: number) => accounts.find((a) => a.id === id)?.name ?? `Account ${id}`;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Email capture"
        description="Drop an .eml file or paste an e-mail to create a note of type Email: subject as title, sender and recipients, the text and allowed attachments. Nothing is sent anywhere and nobody is created for you."
        badge={
          <span className={`bx-cs-pill ${status.watcher_enabled && status.watch_folder ? 'is-on' : 'is-off'}`}>
            <span className="bx-cs-dot" />
            {status.watcher_enabled && status.watch_folder ? 'Folder watcher on' : 'Folder watcher off'}
          </span>
        }
      />

      <div className="bx-cs-board space-y-6">

      <div className={`${card} bx-cs-card bx-cs-c7`}>
        <h3 id="sc-import-email" className="text-base font-semibold text-apple-gray-900 mb-4">Import an e-mail</h3>
        <div className="space-y-4">
          <div
            role="button"
            tabIndex={0}
            data-testid="eml-dropzone"
            onClick={() => fileInput.current?.click()}
            onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileInput.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pickFile(e.dataTransfer.files?.[0]);
            }}
            className={`bx-cs-drop flex flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed p-6 cursor-pointer text-center transition-colors ${
              dragging ? 'border-apple-blue-500 bg-apple-blue-50' : 'border-apple-gray-300 hover:bg-apple-gray-50'
            }`}
          >
            <FileUp className="w-6 h-6 text-apple-gray-500" />
            <p className="text-sm text-apple-gray-800">{file ? file.name : 'Drop an .eml file here or click to choose one'}</p>
            {!file && <p className="bx-cs-drop-hint text-xs text-apple-gray-500">Only .eml files are read, nothing leaves this computer</p>}
            <input ref={fileInput} type="file" accept=".eml,message/rfc822" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
          </div>

          <div>
            <label htmlFor="email-paste" className="block text-sm font-medium text-apple-gray-700 mb-1">
              Or paste the e-mail
            </label>
            <textarea
              id="email-paste"
              rows={5}
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setFile(null);
                setPreview(null);
              }}
              placeholder={'From: …\nTo: …\nSubject: …\n\nText of the e-mail (headers are optional)'}
              className={`${input} font-mono`}
            />
            <div className="mt-2 flex gap-2">
              <button type="button" className={secondary} disabled={!canPreview || busy !== null} onClick={() => runPreview({ file, rawText })}>
                {busy === 'preview' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
                Preview
              </button>
              {(file || rawText || preview) && (
                <button type="button" className={secondary} onClick={reset} disabled={busy !== null}>
                  Clear
                </button>
              )}
            </div>
          </div>

          {preview && (
            <div className="rounded-lg bg-apple-gray-50 p-4 space-y-3" data-testid="email-preview">
              <div>
                <p className="text-sm font-semibold text-apple-gray-900">{preview.subject}</p>
                <p className="text-xs text-apple-gray-600">
                  {preview.from ? `From ${preview.from.name || preview.from.address}` : 'No sender found'}
                  {preview.date ? ` · ${preview.date.slice(0, 10)}` : ' · no date in the e-mail, the note gets no date'}
                  {preview.to.length ? ` · to ${preview.to.map((a) => a.name || a.address).join(', ')}` : ''}
                </p>
              </div>
              {preview.body_preview && <p className="text-xs text-apple-gray-700 whitespace-pre-wrap line-clamp-4">{preview.body_preview}</p>}

              {preview.duplicate && (
                <div className="rounded-md border border-warning bg-warning-light text-warning-dark text-sm p-3">
                  This e-mail was already imported as{' '}
                  <Link className="underline" to={`/?account=${preview.duplicate.account_id}&note=${preview.duplicate.note_id}`}>
                    {preview.duplicate.title}
                  </Link>
                  . Importing again creates a second note.
                </div>
              )}

              {preview.attachments.length > 0 && (
                <div>
                  <label className="flex items-center gap-2 text-sm font-medium text-apple-gray-700">
                    <input type="checkbox" checked={includeAttachments} onChange={(e) => setIncludeAttachments(e.target.checked)} />
                    Store attachments
                  </label>
                  <ul className="mt-1 text-xs text-apple-gray-600 space-y-0.5">
                    {preview.attachments.map((a, i) => (
                      <li key={`${a.filename}-${i}`} className={a.accepted ? '' : 'text-apple-gray-400 line-through'}>
                        {describeAttachment(a)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {(preview.suggestions.customers.length > 0 || preview.suggestions.people.length > 0) && (
                <div>
                  <p className="text-sm font-medium text-apple-gray-700">Assign to the note (matches in your data)</p>
                  <div className="mt-1 space-y-1">
                    {preview.suggestions.customers.map((c) => (
                      <label key={`c${c.id}`} className="flex items-center gap-2 text-sm text-apple-gray-800">
                        <input type="checkbox" checked={customerIds.includes(c.id)} onChange={() => toggle(customerIds, setCustomerIds, c.id)} />
                        {c.name} <span className="text-xs text-apple-gray-500">customer contact · {c.matched_address}</span>
                      </label>
                    ))}
                    {preview.suggestions.people.map((p) => (
                      <label key={`p${p.id}`} className="flex items-center gap-2 text-sm text-apple-gray-800">
                        <input type="checkbox" checked={personIds.includes(p.id)} onChange={() => toggle(personIds, setPersonIds, p.id)} />
                        {p.name} <span className="text-xs text-apple-gray-500">person · same name as {p.matched_address}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-end gap-4">
                <div className="min-w-[14rem]">
                  <label htmlFor="email-account" className="block text-sm font-medium text-apple-gray-700 mb-1">
                    Account
                  </label>
                  <BxSelect id="email-account" value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')} className={input}>
                    <option value="">Default account (General Activities)</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                        {preview.suggestions.account_ids.includes(a.id) ? ' (suggested)' : ''}
                      </option>
                    ))}
                  </BxSelect>
                </div>
                <label className="flex items-center gap-2 text-sm text-apple-gray-700 pb-2">
                  <input type="checkbox" checked={isSensitive} onChange={(e) => setIsSensitive(e.target.checked)} />
                  Mark as sensitive
                </label>
                <button type="button" className={primary} disabled={busy !== null} onClick={() => doImport(!!preview.duplicate)}>
                  {busy === 'import' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
                  {preview.duplicate ? 'Import again' : 'Create note'}
                </button>
              </div>
            </div>
          )}

          {result?.created && (
            <div className="rounded-md border border-success bg-success-light text-success-dark text-sm p-3" data-testid="email-result">
              Created{' '}
              <Link className="underline" to={`/?account=${result.note.account_id}&note=${result.note.note_id}`}>
                {result.note.title}
              </Link>{' '}
              in {result.note.account_name ?? accountName(result.note.account_id)}
              {result.attachments_stored ? `, ${result.attachments_stored} attachment(s) stored` : ''}
              {result.attachments_skipped?.length ? `, ${result.attachments_skipped.length} skipped (${result.attachments_skipped.map((a) => a.filename).join(', ')})` : ''}.
              {result.suggestions.customers.length + result.suggestions.people.length > 0 && ' Some contacts match but were not assigned.'}
            </div>
          )}
        </div>
      </div>

      <div className={`${card} bx-cs-card bx-cs-c5`}>
        <h3 id="sc-folder-watcher" className="text-base font-semibold text-apple-gray-900 mb-1">Folder watcher</h3>
        <p className="text-xs text-apple-gray-500 mb-4">
          Optional. Every few minutes the .eml files in a folder are imported (for example a folder your mail app saves to). Imported and duplicate files move to a{' '}
          <code>processed</code> subfolder, files that fail to <code>failed</code>. Contacts are never assigned automatically.
        </p>
        <div className="space-y-4 bx-cs-rows">
          <div className="bx-cs-row flex items-center justify-between gap-4">
            <label className="text-sm font-medium text-apple-gray-700">Check the folder automatically</label>
            <Switch checked={status.watcher_enabled} onChange={toggleWatcher} label="Check the folder automatically" disabled={busy !== null} />
          </div>
          <div className="bx-cs-row bx-cs-stack">
            <label htmlFor="watch-folder" className="block text-sm font-medium text-apple-gray-700 mb-1">
              Folder (full path)
            </label>
            <div className="flex gap-2">
              <input
                id="watch-folder"
                value={folderInput}
                onChange={(e) => setFolderInput(e.target.value)}
                placeholder="/Users/you/Mail-Inbox"
                className={input}
                onKeyDown={(e) => e.key === 'Enter' && saveSettings({ watch_folder: folderInput })}
              />
              <button type="button" className={secondary} disabled={busy !== null} onClick={() => saveSettings({ watch_folder: folderInput })}>
                <FolderOpen className="w-4 h-4" />
                Save
              </button>
            </div>
            {status.folder_problem && <p className="text-xs text-error-dark mt-1">{status.folder_problem}</p>}
          </div>
          <div className="bx-cs-row bx-cs-stack max-w-sm">
            <label htmlFor="watch-account" className="block text-sm font-medium text-apple-gray-700 mb-1">
              Account for these notes
            </label>
            <BxSelect
              id="watch-account"
              value={status.default_account_id ?? ''}
              disabled={busy !== null}
              onChange={(e) => saveSettings({ default_account_id: e.target.value ? Number(e.target.value) : 0 })}
              className={input}
            >
              <option value="">Default account (General Activities)</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </BxSelect>
          </div>
          <div className="bx-cs-summary flex flex-wrap items-center gap-3 p-3 bg-apple-gray-50 rounded-lg">
            <p className="text-sm text-apple-gray-800 flex-1 min-w-[10rem]" data-testid="watcher-summary">
              {status.last_run_at && summary ? (
                <>
                  Last run {parseServerDate(status.last_run_at).toLocaleString()}: <span className="font-semibold">{describeWatcherRun(summary)}</span>
                  {summary.suggestions > 0 && `; ${summary.suggestions} contact match(es) were not assigned`}.
                </>
              ) : (
                'The watcher has not run yet.'
              )}
            </p>
            <button type="button" className={primary} disabled={busy !== null || !status.watch_folder} onClick={runNow} title="Import the files in the folder now">
              {busy === 'run' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              Run now
            </button>
          </div>
          {summary && summary.items.length > 0 && (
            <ul className="text-xs text-apple-gray-600 space-y-0.5">
              {summary.items.map((item, i) => (
                <li key={`${item.file}-${i}`}>
                  <span className="font-medium">{item.file}</span>: {item.status}
                  {item.title ? ` · ${item.title}` : ''}
                  {item.error ? ` · ${item.error}` : ''}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {status.recent.length > 0 && (
        <div className={`${card} bx-cs-card bx-cs-c12`}>
          <h3 id="sc-recent-emails" className="text-base font-semibold text-apple-gray-900 mb-3">Recent e-mails</h3>
          <ul className="space-y-1 bx-cs-links">
            {status.recent.map((r) => (
              <li key={r.id} className="text-sm text-apple-gray-800">
                {r.note_id ? (
                  <Link className="underline" to={`/?note=${r.note_id}`}>
                    {r.subject || '(no subject)'}
                  </Link>
                ) : (
                  r.subject || '(no subject)'
                )}{' '}
                <span className="text-xs text-apple-gray-500">
                  {r.status} · {r.source}
                  {r.captured_at ? ` · ${parseServerDate(r.captured_at).toLocaleString()}` : ''}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      </div>
    </div>
  );
}

export default EmailCaptureSection;
