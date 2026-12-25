import { useEffect, useMemo, useState } from 'react';
import { NotebookText } from 'lucide-react';
import {
  createNotebook, getNotebookFile, getNotebooks, getNotebookState, previewNotebook, sendToNotebook, type Notebook, type NotebookPreview,
} from '../../services/api';
import { getErrorMessage } from '../../utils/errorHandler';
import { saveBlob } from '../account-export/download';
import AiBubbles from '../common/AiBubbles';
import BxSelect from '../common/BxSelect';
import { showToast } from '../common/Toast';
import ConnectionDialog, { fieldClass } from './ConnectionDialog';

const NEW = '+new';
const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1000)).toLocaleString('de-DE')} kB`;

interface Props { accountId?: number; noteId?: number; onClose: () => void }

/** Send a note or the notes of an account to NotebookLM, or save them as a file. Shows the exact text first. */
export default function NotebookDialog({ accountId, noteId, onClose }: Props) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [notebooks, setNotebooks] = useState<Notebook[] | null>(null);
  const [notebook, setNotebook] = useState('');
  const [newName, setNewName] = useState('');
  const [exclude, setExclude] = useState<number[]>([]);
  const [again, setAgain] = useState(false);
  const [preview, setPreview] = useState<NotebookPreview | null>(null);
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const what = useMemo(() => ({ account_id: accountId, note_id: noteId, exclude, again, notebook: notebook && notebook !== NEW ? notebook : undefined }), [accountId, noteId, exclude, again, notebook]);

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        const state = await getNotebookState();
        if (!live) return;
        setSignedIn(state.signed_in);
        if (!state.signed_in) return;
        const all = await getNotebooks();
        if (!live) return;
        setNotebooks(all);
        if (all.some((n) => n.id === state.last_notebook)) setNotebook(state.last_notebook!);
      } catch (e) { if (live) setError(getErrorMessage(e)); }
    })();
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const request = new AbortController();
    setPreview(null);
    previewNotebook(what, request.signal).then(setPreview).catch((e) => { if (!request.signal.aborted) setError(getErrorMessage(e)); });
    return () => request.abort();
  }, [what, round]);

  const act = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError('');
    try { await fn(); } catch (e) { setError(getErrorMessage(e)); setRound((n) => n + 1); }
    setBusy('');
  };
  const send = () => act('Sending to NotebookLM', async () => {
    const r = await sendToNotebook({ ...what, confirm: preview!.confirm });
    showToast(`Sent ${r.notes} ${r.notes === 1 ? 'note' : 'notes'} to NotebookLM`, 'success');
    onClose();
  });
  const make = () => act('Making the notebook', async () => {
    const made = await createNotebook(newName);
    setNotebooks((all) => [...(all ?? []), made]);
    setNotebook(made.id);
    setNewName('');
  });
  const save = () => act('Saving the file', async () => {
    const file = await getNotebookFile({ account_id: accountId, note_id: noteId, exclude });
    saveBlob(file.blob, file.filename);
    showToast(`Saved ${file.filename}`, 'success');
  });

  const chosen = notebook && notebook !== NEW;
  const left = preview ? [
    preview.sensitive_left_out && `${preview.sensitive_left_out} sensitive`,
    preview.archived_left_out && `${preview.archived_left_out} archived`,
  ].filter(Boolean).join(' and ') : '';
  const anySent = preview?.notes.some((n) => n.sent) ?? false;

  return (
    <ConnectionDialog title="Send to NotebookLM" icon={<NotebookText className="w-5 h-5" />} onClose={onClose}
      hint="The text below goes to Google when you click Send, and nothing else."
      footer={(
        <>
          <button type="button" className="btn btn-secondary" disabled={!!busy || !preview?.notes.length} onClick={save}>Save as Markdown file</button>
          <button type="button" className="btn btn-primary" disabled={!!busy || !chosen || !preview?.sources.length} onClick={send}>Send</button>
        </>
      )}>
      {signedIn === false && <p className="text-sm text-apple-gray-700">You are not signed in to Google (Settings, Connected tools, NotebookLM). You can save the file and add it to a notebook by hand.</p>}
      {notebooks && (
        <label className="text-sm text-apple-gray-800">Notebook
          <BxSelect className={`${fieldClass} w-full mt-1`} aria-label="Notebook" value={notebook} onChange={(e) => setNotebook(e.target.value)}>
            <option value="">Choose…</option>
            {notebooks.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            <option value={NEW}>New notebook…</option>
          </BxSelect>
        </label>
      )}
      {notebook === NEW && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void make(); }}>
          <input autoFocus className={`${fieldClass} flex-1`} aria-label="Name of the new notebook" placeholder="Name of the new notebook" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button type="submit" className="btn btn-secondary" disabled={!!busy || !newName.trim()}>Create</button>
        </form>
      )}
      {accountId !== undefined && preview && preview.notes.length > 0 && (
        <fieldset className="text-sm text-apple-gray-800">
          <legend className="mb-1">Notes</legend>
          <div className="max-h-40 overflow-y-auto border border-apple-gray-200 rounded-lg p-2 flex flex-col gap-1">
            {preview.notes.map((n) => (
              <label key={n.id} className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={!exclude.includes(n.id)} disabled={!!busy}
                onChange={() => setExclude((ids) => (ids.includes(n.id) ? ids.filter((x) => x !== n.id) : [...ids, n.id]))} />
                <span className="min-w-0 break-words">{n.title}{n.sent && <span className="text-apple-gray-600"> · already in this notebook</span>}</span></label>
            ))}
          </div>
        </fieldset>
      )}
      {(anySent || again) && <label className="flex items-center gap-2 text-sm text-apple-gray-800"><input type="checkbox" checked={again} disabled={!!busy} onChange={(e) => setAgain(e.target.checked)} />Send unchanged notes again</label>}
      {left && <p className="text-xs text-apple-gray-600">Left out: {left} {preview!.sensitive_left_out + preview!.archived_left_out === 1 ? 'note' : 'notes'}.</p>}
      {!preview && !error && <AiBubbles variant="field" label="Putting the text together" />}
      {preview && preview.sources.length === 0 && <p className="text-sm text-apple-gray-700" role="status">{preview.notes.length ? 'There is nothing new to send.' : 'There is no note to send.'}</p>}
      {preview?.sources.map((s) => (
        <div key={s.title}>
          <p className="text-xs text-apple-gray-600 mb-1">{s.title} · {kb(s.bytes)}</p>
          <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-sm font-sans border border-apple-gray-200 rounded-lg p-3 text-apple-gray-900">{s.text}</pre>
        </div>
      ))}
      {busy && <AiBubbles variant="field" label={busy} />}
      {error && <p className="text-sm text-error" role="alert">{error}</p>}
    </ConnectionDialog>
  );
}
