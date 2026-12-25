import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, FileUp, Search, X } from 'lucide-react';
import { importEmail, previewEmail } from '../../../services/api/email-capture.api';
import { importIcsEvent, previewIcs } from '../../../services/api/calendar.api';
import type { Account, CalendarImportEvent, CalendarImportPreview, EmailImportResult, EmailPreview, EmailSuggestions } from '../../../types';
import type { CaptureKind } from './captureKind';
import AiBubbles from '../../common/AiBubbles';
import BxSelect from '../../common/BxSelect';
import NoAccountYet from '../../common/NoAccountYet';
import UnsavedChangesDialog from '../../common/UnsavedChangesDialog';
import { useDialogClose } from '../../../hooks/useDialogClose';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { parseTranscript, transcriptTitle, transcriptToNote } from '../../../utils/teamsTranscript';

/** Shell of every Bubble dialog on the Home board: backdrop, Escape, focus on open and back on close. `dirty` asks before closing. */
function Dialog({ title, onClose, children, wide, dirty = false }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean; dirty?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const closing = useDialogClose({ dirty, onClose });
  useFocusTrap(ref, true, ref);
  return (
    <div role="presentation" className="bx-modal-bg" onMouseDown={(e) => e.target === e.currentTarget && closing.requestClose()}>
      <div className={`bx-modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <div className="bx-modal-h"><h3>{title}</h3><button className="bx-x" onClick={closing.requestClose} aria-label="Close"><X className="w-4 h-4" /></button></div>
        {children}
      </div>
      {closing.confirming && <UnsavedChangesDialog onDiscard={closing.discard} onKeepEditing={closing.keepEditing} />}
    </div>
  );
}

/** Pick one account (for a new note), with search. `accounts` is null while they load. */
export function AccountPickDialog({ accounts, failed = false, onRetry, title, onPick, onClose }: { accounts: Account[] | null; failed?: boolean; onRetry?: () => void; title: string; onPick: (id: number) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => (accounts ?? []).filter((a) => !q.trim() || a.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name)), [accounts, q]);
  return (
    <Dialog title={title} onClose={onClose}>
      <label className="bx-modal-search"><Search className="w-4 h-4" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search accounts" /></label>
      <ul className="bx-pick">
        {list.map((a) => <li key={a.id}><button onClick={() => onPick(a.id)}>{a.name}<small>{a.notes_count ?? 0} notes</small></button></li>)}
        {!failed && !accounts && <li><AiBubbles variant="field" label="Loading accounts" /></li>}
        {failed && !accounts?.length && <li className="bx-none">Could not load the accounts. <button type="button" className="underline" style={{ justifyContent: "center" }} onClick={onRetry}>Try again</button></li>}
        {!failed && accounts?.length === 0 && <li><NoAccountYet onLeave={onClose} /></li>}
        {!!accounts?.length && list.length === 0 && <li className="bx-none">No account found</li>}
      </ul>
    </Dialog>
  );
}

const toggle = (list: number[], id: number) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

function Suggestions({ s, customerIds, personIds, setCustomerIds, setPersonIds }: {
  s: EmailSuggestions; customerIds: number[]; personIds: number[]; setCustomerIds: (v: number[]) => void; setPersonIds: (v: number[]) => void;
}) {
  if (s.customers.length + s.people.length === 0) return null;
  return (
    <fieldset className="bx-fs"><legend>Matched contacts</legend>
      {s.customers.map((c) => <label key={`c${c.id}`}><input type="checkbox" checked={customerIds.includes(c.id)} onChange={() => setCustomerIds(toggle(customerIds, c.id))} />{c.name}<small>customer · {c.matched_address}</small></label>)}
      {s.people.map((p) => <label key={`p${p.id}`}><input type="checkbox" checked={personIds.includes(p.id)} onChange={() => setPersonIds(toggle(personIds, p.id))} />{p.name}<small>team · {p.matched_address}</small></label>)}
    </fieldset>
  );
}

interface CaptureProps {
  kind: CaptureKind;
  accounts: Account[];
  initialFile?: File | null;
  initialText?: string;
  onClose: () => void;
}

/**
 * Import of one e-mail (.eml or pasted) or one calendar invitation (.ics) as a note.
 * Same steps as Settings: pick the source, preview (writes nothing), then Import.
 */
export function CaptureDialog({ kind, accounts, initialFile, initialText, onClose }: CaptureProps) {
  const isMail = kind === 'email';
  const [file, setFile] = useState<File | null>(initialFile ?? null);
  const [text, setText] = useState(initialText ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mail, setMail] = useState<EmailPreview | null>(null);
  const [cal, setCal] = useState<CalendarImportPreview | null>(null);
  const [uid, setUid] = useState('');
  const [accountId, setAccountId] = useState<number | ''>('');
  const [customerIds, setCustomerIds] = useState<number[]>([]);
  const [personIds, setPersonIds] = useState<number[]>([]);
  const [sensitive, setSensitive] = useState(false);
  const [withAttachments, setWithAttachments] = useState(true);
  const [done, setDone] = useState<EmailImportResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const source = { file, rawText: text };
  const event: CalendarImportEvent | undefined = cal?.events.find((e) => e.uid === uid);
  const suggestions: EmailSuggestions | undefined = isMail ? mail?.suggestions : event?.suggestions;
  const duplicate = isMail ? mail?.duplicate : event?.duplicate;
  const canPreview = !!file || text.trim().length > 0;

  const adopt = (s: EmailSuggestions | undefined) => {
    setCustomerIds(s ? s.customers.map((c) => c.id) : []);
    setPersonIds(s ? s.people.map((p) => p.id) : []);
    setAccountId(s && s.account_ids.length === 1 ? s.account_ids[0] : '');
  };

  const runPreview = async () => {
    setBusy(true); setError(null);
    try {
      if (isMail) {
        const p = await previewEmail(source);
        setMail(p); adopt(p.suggestions);
      } else {
        const p = await previewIcs(source);
        setCal(p);
        const first = p.events[0];
        setUid(first?.uid ?? ''); adopt(first?.suggestions);
        if (!first) setError('No event found in this invitation.');
      }
    } catch (e) {
      const err = e as { response?: { data?: { detail?: string } }; message?: string };
      setError(err.response?.data?.detail || err.message || 'Could not read it');
    } finally { setBusy(false); }
  };

  useEffect(() => { if (initialFile || (initialText && initialText.trim())) void runPreview(); /* once, for a dropped or pasted source */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const doImport = async (allowDuplicate: boolean) => {
    setBusy(true); setError(null);
    try {
      const acc = accountId === '' ? null : accountId;
      const r = isMail
        ? await importEmail(source, { accountId: acc, customerIds, personIds, isSensitive: sensitive, includeAttachments: withAttachments, allowDuplicate })
        : await importIcsEvent(source, { uid, accountId: acc, customerIds, personIds, isSensitive: sensitive, allowDuplicate });
      setDone(r as EmailImportResult);
    } catch (e) {
      const err = e as { response?: { data?: { detail?: string } }; message?: string };
      setError(err.response?.data?.detail || err.message || 'The import failed');
    } finally { setBusy(false); }
  };

  const hasPreview = isMail ? !!mail : !!event;
  const title = isMail ? 'Capture an e-mail' : 'Capture an invitation';

  return (
    <Dialog title={title} onClose={onClose} wide dirty={!done && !!text.trim()}>
      {done ? (
        <div className="bx-modal-b">
          <p className="bx-ok"><Check className="w-4 h-4" />{done.duplicate ? 'Already imported: ' : 'Note created: '}<b>{done.note.title}</b>{done.note.account_name ? ` (${done.note.account_name})` : ''}</p>
          <div className="bx-modal-f">
            <Link className="bx-pill bx-pill-pri" to={`/?account=${done.note.account_id}&note=${done.note.note_id}`} onClick={onClose}>Open the note</Link>
            <button className="bx-pill bx-pill-ghost" onClick={onClose}>Close</button>
          </div>
        </div>
      ) : (
        <div className="bx-modal-b">
          {!hasPreview && (
            <>
              <div className="bx-src">
                <button className="bx-pill bx-pill-soft" onClick={() => fileInput.current?.click()}><FileUp className="w-4 h-4" />{file ? file.name : `Choose ${isMail ? 'an .eml' : 'an .ics'} file`}</button>
                <input ref={fileInput} type="file" hidden accept={isMail ? '.eml,message/rfc822' : '.ics,text/calendar'} onChange={(e) => { setFile(e.target.files?.[0] ?? null); if (e.target.files?.[0]) setText(''); }} />
                <span>or paste the {isMail ? 'e-mail text' : 'invitation text'}</span>
              </div>
              <textarea className="bx-ta" rows={8} value={text} disabled={!!file} onChange={(e) => setText(e.target.value)}
                placeholder={isMail ? 'From: …\nSubject: …\n\nMessage' : 'BEGIN:VCALENDAR …'} />
              <div className="bx-modal-f">
                <button className="bx-pill bx-pill-pri" disabled={!canPreview || busy} onClick={() => void runPreview()}>{busy ? 'Reading…' : 'Preview'}</button>
                {file && <button className="bx-pill bx-pill-ghost" onClick={() => setFile(null)}>Remove file</button>}
              </div>
            </>
          )}

          {hasPreview && (
            <>
              <div className="bx-prev">
                {isMail && mail && (
                  <>
                    <h4>{mail.subject || '(no subject)'}</h4>
                    <p><b>From</b> {mail.from ? `${mail.from.name ? `${mail.from.name} ` : ''}<${mail.from.address}>` : 'unknown'}</p>
                    <p><b>To</b> {[...mail.to, ...mail.cc].map((a) => a.name || a.address).join(', ') || 'unknown'}</p>
                    {mail.date && <p><b>Date</b> {new Date(mail.date).toLocaleString()}</p>}
                    <pre>{mail.body_preview}</pre>
                    {mail.attachments.length > 0 && (
                      <label className="bx-chk"><input type="checkbox" checked={withAttachments} onChange={(e) => setWithAttachments(e.target.checked)} />Store {mail.attachments.filter((a) => a.accepted).length} of {mail.attachments.length} attachment(s)</label>
                    )}
                  </>
                )}
                {!isMail && cal && event && (
                  <>
                    {cal.events.length > 1 && (
                      <BxSelect className="bx-sel" value={uid} onChange={(e) => { setUid(e.target.value); adopt(cal.events.find((x) => x.uid === e.target.value)?.suggestions); }} aria-label="Event">
                        {cal.events.map((x) => <option key={x.uid} value={x.uid}>{x.summary || '(no title)'}{x.date ? ` · ${x.date}` : ''}</option>)}
                      </BxSelect>
                    )}
                    <h4>{event.summary || '(no title)'}</h4>
                    <p><b>When</b> {event.date ?? ''} {event.all_day ? '(all day)' : `${event.start?.slice(11, 16) ?? ''}${event.end ? ` – ${event.end.slice(11, 16)}` : ''}`}</p>
                    {event.location && <p><b>Where</b> {event.location}</p>}
                    {event.organizer && <p><b>Organizer</b> {event.organizer.name || event.organizer.email}</p>}
                    {event.attendees.length > 0 && <p><b>People</b> {event.attendees.map((a) => a.name || a.email).join(', ')}</p>}
                  </>
                )}
              </div>
              {duplicate && <p className="bx-warn"><AlertTriangle className="w-4 h-4" />Already imported as the note “{duplicate.title}”. Import anyway only if you want a second copy.</p>}
              {suggestions && <Suggestions s={suggestions} customerIds={customerIds} personIds={personIds} setCustomerIds={setCustomerIds} setPersonIds={setPersonIds} />}
              <label className="bx-fld">Account
                <BxSelect className="bx-sel" value={accountId} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">Default account</option>
                  {[...accounts].sort((a, b) => a.name.localeCompare(b.name)).map((a) => <option key={a.id} value={a.id}>{a.name}{suggestions?.account_ids.includes(a.id) ? ' (suggested)' : ''}</option>)}
                </BxSelect>
              </label>
              <label className="bx-chk"><input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} />Mark the note as sensitive</label>
              <div className="bx-modal-f">
                <button className="bx-pill bx-pill-pri" disabled={busy} onClick={() => void doImport(false)}>{busy ? 'Importing…' : 'Import'}</button>
                {duplicate && <button className="bx-pill bx-pill-ghost" disabled={busy} onClick={() => void doImport(true)}>Import anyway</button>}
                <button className="bx-pill bx-pill-ghost" onClick={() => { setMail(null); setCal(null); setError(null); }}>Back</button>
              </div>
            </>
          )}
          {error && <p className="bx-err" role="alert">{error}</p>}
        </div>
      )}
    </Dialog>
  );
}

/**
 * Teams transcript (.vtt from Teams "Download transcript", or text copied from the transcript pane) as a new note:
 * pick the account, see who spoke, then the note editor opens with participants and the transcript filled in (use
 * AI rewrite there for a summary and next steps). Nothing is saved before you save the note.
 */
export function TeamsTranscriptDialog({ accounts, initialFile, onClose, onCreate }: {
  accounts: Account[];
  initialFile?: File | null;
  onClose: () => void;
  onCreate: (accountId: number, draft: { title: string; content: string }) => void;
}) {
  const sorted = useMemo(() => [...accounts].sort((a, b) => a.name.localeCompare(b.name)), [accounts]);
  const [accountId, setAccountId] = useState<number | ''>('');
  const [file, setFile] = useState<File | null>(initialFile ?? null);
  const [text, setText] = useState('');
  const [raw, setRaw] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!file) { setRaw(text); return; }
    let live = true;
    file.text().then((t) => { if (live) setRaw(t); }).catch(() => { if (live) setRaw(''); });
    return () => { live = false; };
  }, [file, text]);

  const turns = useMemo(() => parseTranscript(raw), [raw]);
  const speakers = useMemo(() => [...new Set(turns.map((t) => t.speaker))].filter((s) => s !== 'Unknown'), [turns]);
  const ready = accountId !== '' && turns.length > 0;

  return (
    <Dialog title="Teams transcript" onClose={onClose} wide dirty={!!text.trim()}>
      <div className="bx-modal-b bx-teams">
      <p className="bx-modal-p">Download the transcript in Teams (Recap → Transcript → Download .vtt) or copy it from the transcript pane. It becomes a new note you can rewrite with AI.</p>
      <div className="bx-field">
        <span>Account</span>
        <BxSelect value={accountId === '' ? '' : String(accountId)} onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : '')} aria-label="Account">
          <option value="">Choose an account…</option>
          {sorted.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
        </BxSelect>
      </div>
      <div className="bx-row">
        <button className="bx-pill bx-pill-soft" onClick={() => fileInput.current?.click()}><FileUp className="w-4 h-4" />{file ? file.name : 'Choose a .vtt file'}</button>
        <input ref={fileInput} type="file" hidden accept=".vtt,.txt,text/vtt,text/plain" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setText(''); }} />
        {file && <button className="bx-pill bx-pill-ghost" onClick={() => setFile(null)}>Remove file</button>}
      </div>
      {!file && (
        <textarea className="bx-ta" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="…or paste the transcript here" aria-label="Transcript text" />
      )}
      {raw.trim() && (
        <p className="bx-modal-p" role="status">
          {turns.length === 0
            ? 'No speaker turns found. Is this a Teams transcript?'
            : `${turns.length} turns${speakers.length ? ` · ${speakers.length} speaker${speakers.length === 1 ? '' : 's'}: ${speakers.slice(0, 6).join(', ')}${speakers.length > 6 ? ' …' : ''}` : ''}`}
        </p>
      )}
      <div className="bx-row bx-row-end">
        <button className="bx-pill bx-pill-ghost" onClick={onClose}>Cancel</button>
        <button className="bx-pill bx-pill-pri" disabled={!ready} onClick={() => accountId !== '' && onCreate(accountId, { title: transcriptTitle(file?.name), content: transcriptToNote(turns) })}>
          Create note
        </button>
      </div>
      </div>
    </Dialog>
  );
}
