/**
 * Settings -> Import / Export: a folder of Markdown files (or a .zip) as notes of one account. Picking files or another
 * account shows a preview right away; nothing is written before Import. Rules: backend app/services/markdown_import.py.
 */
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, FolderOpen } from 'lucide-react';
import type { Account } from '../../../types';
import AiBubbles from '../../common/AiBubbles';
import BxSelect from '../../common/BxSelect';
import { showToast } from '../../common/Toast';
import { importMarkdown, type MarkdownImportResult } from '../../../services/api';
import { ACCOUNT_NAME_CLASS, maskAccountText } from '../../../utils/account/accountMask';
import { countOf, importableFiles } from '../../../utils/import/markdownFiles';

const SHOWN = 100;

export function MarkdownImportCard({ accounts }: { accounts: Account[] }) {
  const [accountId, setAccountId] = useState<number | ''>('');
  const [files, setFiles] = useState<File[]>([]);
  const [result, setResult] = useState<MarkdownImportResult | null>(null);
  const [busy, setBusy] = useState<'' | 'Reading the files' | 'Importing the notes'>('');
  const [error, setError] = useState('');
  const latest = useRef(0);

  const send = async (account: number | '', chosen: File[], dryRun: boolean) => {
    const mine = ++latest.current;
    setError('');
    if (dryRun) setResult(null);
    if (account === '' || chosen.length === 0) { setBusy(''); return; }
    setBusy(dryRun ? 'Reading the files' : 'Importing the notes');
    try {
      const answer = await importMarkdown(account, chosen, dryRun);
      if (mine !== latest.current) return;
      setResult(answer);
      if (!dryRun) showToast(`${countOf(answer.created_ids.length, 'note')} imported.`, 'success');
    } catch (e) {
      if (mine !== latest.current) return;
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof detail === 'string' ? detail : 'The files could not be read. Nothing was imported.');
    }
    setBusy('');
  };

  const pick = (input: HTMLInputElement) => {
    const chosen = importableFiles(input.files ?? []);
    const any = (input.files?.length ?? 0) > 0;
    input.value = ''; // the same folder can be picked again
    if (!any) return;
    setFiles(chosen);
    if (chosen.length === 0) { latest.current++; setBusy(''); setResult(null); setError('No Markdown files (.md) in there.'); return; }
    void send(accountId, chosen, true);
  };

  const done = result !== null && !result.dry_run;
  const picker = 'btn btn-secondary cursor-pointer inline-flex items-center gap-2 focus-within:ring-2';

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 bz-card" data-testid="markdown-import">
      <h3 id="sc-import-markdown" className="text-base font-semibold text-apple-gray-900 mb-1 flex items-center gap-2 bz-h3">
        <FileText className="w-4 h-4" /> Import notes from Markdown files
      </h3>
      <p className="text-sm text-apple-gray-600 mb-3">
        For notes from Obsidian, Notion or another app. Choose the account, then a folder or a .zip file. You see a preview first; nothing is written until you click Import.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <BxSelect value={accountId} aria-label="Account for the notes" disabled={busy === 'Importing the notes'}
          onChange={(e) => { const id = e.target.value ? Number(e.target.value) : ''; setAccountId(id); void send(id, files, true); }}
          className="px-3 py-2 text-sm rounded-lg border border-apple-gray-300 bg-surface min-w-[14rem]">
          <option value="">Choose an account…</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{maskAccountText(a.name)}</option>)}
        </BxSelect>
        <label className={picker}>
          <FolderOpen className="w-4 h-4" aria-hidden="true" /> Choose folder…
          <input type="file" multiple className="sr-only" aria-label="Markdown folder" onChange={(e) => pick(e.target)}
            ref={(el) => el?.setAttribute('webkitdirectory', '')} />
        </label>
        <label className={picker}>
          Files or .zip…
          <input type="file" multiple accept=".md,.markdown,.zip,.png,.jpg,.jpeg,.gif,.webp" className="sr-only" aria-label="Markdown files or zip" onChange={(e) => pick(e.target)} />
        </label>
      </div>
      {files.length > 0 && accountId === '' && <p className="mt-3 text-sm text-apple-gray-600">{countOf(files.length, 'file')} chosen. Now choose the account.</p>}
      {busy && <div className="mt-3"><AiBubbles variant="field" label={busy} /></div>}
      {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
      {result && !busy && (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-apple-gray-800" role="status">
            {done
              ? <>{countOf(result.created_ids.length, 'note')} imported into <span className={ACCOUNT_NAME_CLASS}>{result.account_name}</span>. <Link className="text-primary underline" to={`/?account=${result.account_id}`}>Open the notes</Link></>
              : <><strong>{countOf(result.new, 'new note')}</strong>{result.images > 0 && <> with {countOf(result.images, 'picture')}</>}, {result.existing} already there.
                {result.room !== null && <> Room for {countOf(result.room, 'more note')} in the free plan.</>}</>}
          </p>
          {!done && !result.fits && (
            <p className="text-sm text-error" role="alert">
              These notes do not fit, so nothing can be imported. Choose fewer files, delete notes you no longer need, or see <Link className="underline" to="/settings?section=sponsorship">Sponsorship</Link>.
            </p>
          )}
          {!done && result.notes.length > 0 && (
            <ul className="max-h-64 overflow-y-auto border border-apple-gray-200 rounded-lg divide-y divide-apple-gray-100" aria-label="Notes in these files" tabIndex={0}>
              {result.notes.slice(0, SHOWN).map((n) => (
                <li key={n.path} className="px-3 py-1.5 text-sm flex items-center gap-3">
                  <span className="flex-1 min-w-0 truncate text-apple-gray-800" title={n.path}>{n.title}</span>
                  <span className="flex-shrink-0 text-xs text-apple-gray-500">{n.status === 'new' ? 'New' : 'Already there'}</span>
                </li>
              ))}
              {result.notes.length > SHOWN && <li className="px-3 py-1.5 text-xs text-apple-gray-500">and {result.notes.length - SHOWN} more</li>}
            </ul>
          )}
          {result.skipped.length > 0 && (
            <p className="text-sm text-apple-gray-600">Left out: {result.skipped.slice(0, 5).map((s) => `${s.path} (${s.reason})`).join(', ')}{result.skipped.length > 5 && ` and ${result.skipped.length - 5} more`}.</p>
          )}
          {result.missing_images.length > 0 && (
            <p className="text-sm text-apple-gray-600">
              {countOf(result.missing_images.length, 'picture')} not found, for example {result.missing_images[0].image}. The notes keep the reference.
            </p>
          )}
          {!done && (
            <button type="button" className="btn btn-primary" disabled={result.new === 0 || !result.fits} onClick={() => void send(accountId, files, false)}>
              {result.new === 0 ? 'Nothing new to import' : `Import ${countOf(result.new, 'note')}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
