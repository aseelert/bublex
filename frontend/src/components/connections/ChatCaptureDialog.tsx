import { useEffect, useMemo, useState } from 'react';
import { MessagesSquare } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getAccounts, importChat, previewChat, type ChatPreview } from '../../services/api';
import type { Account } from '../../types';
import { getErrorMessage } from '../../utils/errorHandler';
import AiBubbles from '../common/AiBubbles';
import BxSelect from '../common/BxSelect';
import { showToast } from '../common/Toast';
import ConnectionDialog, { fieldClass } from './ConnectionDialog';

const toggle = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

/** A Slack or Teams chat as a note: paste the text or a link, read the preview, save. The preview writes nothing. */
export default function ChatCaptureDialog({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [input, setInput] = useState('');
  const [preview, setPreview] = useState<ChatPreview | null>(null);
  const [title, setTitle] = useState('');
  const [accountId, setAccountId] = useState<number | ''>('');
  const [people, setPeople] = useState<number[]>([]);
  const [customers, setCustomers] = useState<number[]>([]);
  const [sensitive, setSensitive] = useState(false);
  const [withCustomer, setWithCustomer] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => { getAccounts().then(setAccounts).catch((e) => setError(getErrorMessage(e))); }, []);
  const sorted = useMemo(() => [...accounts].sort((a, b) => a.name.localeCompare(b.name)), [accounts]);

  const read = async () => {
    setBusy(/^https?:\/\/\S+$/.test(input.trim()) ? 'Reading the thread' : 'Reading the chat');
    setError('');
    try {
      const p = await previewChat(input);
      setPreview(p);
      setTitle(p.title);
      setPeople(p.suggestions.people.map((x) => x.id));
      setCustomers(p.suggestions.customers.map((x) => x.id));
      setWithCustomer(p.suggestions.customers.length > 0);
      if (p.suggestions.account_ids.length === 1) setAccountId(p.suggestions.account_ids[0]);
    } catch (e) { setError(getErrorMessage(e)); }
    setBusy('');
  };

  const save = async (again: boolean) => {
    setBusy('Saving the note');
    setError('');
    try {
      const { note, created } = await importChat({
        input, title, account_id: accountId === '' ? null : accountId, person_ids: people, customer_ids: customers,
        is_sensitive: sensitive, with_customer: withCustomer, allow_duplicate: again, confirm: preview!.confirm,
      });
      showToast(created ? `Note created: ${note.title}` : `Already saved: ${note.title}`, 'success');
      onClose();
      navigate(`/notes/${note.note_id}`);
    } catch (e) {
      setError(getErrorMessage(e));
      // the thread changed: show the new text, keep what was filled in
      if ((e as { response?: { status?: number } }).response?.status === 409) await previewChat(input).then(setPreview).catch(() => undefined);
      setBusy('');
    }
  };

  const suggestions = preview ? [
    ...preview.suggestions.customers.map((c) => ({ key: `c${c.id}`, label: `${c.name} (customer)`, on: customers.includes(c.id), flip: () => setCustomers(toggle(customers, c.id)) })),
    ...preview.suggestions.people.map((p) => ({ key: `p${p.id}`, label: `${p.name} (team)`, on: people.includes(p.id), flip: () => setPeople(toggle(people, p.id)) })),
  ] : [];

  return (
    <ConnectionDialog title="Chat as a note" icon={<MessagesSquare className="w-5 h-5" />} onClose={onClose}
      hint="Paste the text of a Slack or Teams chat, or the link of one message."
      footer={preview ? (
        <>
          <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => { setPreview(null); setError(''); }}>Back</button>
          {preview.duplicate
            ? <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => save(true)}>Save a second copy</button>
            : <button type="button" className="btn btn-primary" disabled={!!busy} onClick={() => save(false)}>Save note</button>}
        </>
      ) : <button type="button" className="btn btn-primary" disabled={!!busy || !input.trim()} onClick={read}>Preview</button>}>
      {!preview ? (
        <>
          <textarea autoFocus rows={10} className={`${fieldClass} !h-auto py-2 w-full`} aria-label="Chat text or link" value={input} onChange={(e) => setInput(e.target.value)}
            placeholder={'Alex Morgan  10:31\nThe pilot works.\n\nor https://…slack.com/archives/…'} />
          <p className="text-xs text-apple-gray-600">Pasted text stays on this computer. A link is read from Slack or Microsoft with your own sign-in (Settings, Connected tools, Chats).</p>
        </>
      ) : (
        <>
          {preview.duplicate && <p className="text-sm text-warning" role="status">This chat is already saved as “{preview.duplicate.title}”.</p>}
          <label className="text-sm text-apple-gray-800">Title<input className={`${fieldClass} w-full mt-1`} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="text-sm text-apple-gray-800">Account
            <BxSelect className={`${fieldClass} w-full mt-1`} aria-label="Account" value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')}>
              <option value="">Default account</option>
              {sorted.map((a) => <option key={a.id} value={a.id}>{a.name}{preview.suggestions.account_ids.includes(a.id) ? ' (suggested)' : ''}</option>)}
            </BxSelect>
          </label>
          {suggestions.length > 0 && (
            <fieldset className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-apple-gray-800"><legend className="mb-1">People in this chat</legend>
              {suggestions.map((s) => <label key={s.key} className="flex items-center gap-2"><input type="checkbox" checked={s.on} onChange={s.flip} />{s.label}</label>)}
            </fieldset>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-apple-gray-800">
            <label className="flex items-center gap-2"><input type="checkbox" checked={withCustomer} onChange={(e) => setWithCustomer(e.target.checked)} />A customer took part</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} />Sensitive note</label>
          </div>
          <div>
            <p className="text-xs text-apple-gray-600 mb-1">{preview.messages ? `${preview.messages} ${preview.messages === 1 ? 'message' : 'messages'} · ` : ''}{preview.date.split('-').reverse().join('.')}{preview.cut ? ' · only the first part, the chat is longer' : ''}</p>
            <pre className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words text-sm font-sans border border-apple-gray-200 rounded-lg p-3 text-apple-gray-900">{preview.content}</pre>
          </div>
        </>
      )}
      {busy && <AiBubbles variant="field" label={busy} />}
      {error && <p className="text-sm text-error" role="alert">{error}</p>}
    </ConnectionDialog>
  );
}
