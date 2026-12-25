/**
 * Customer contacts from a vCard file, or from the Contacts app through the Mac app. The preview writes nothing; the
 * button writes exactly the ticked rows. Rules: backend app/services/contacts_import.py.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Contact, FileUp } from 'lucide-react';
import type { Account } from '../../../../types';
import {
  applyContacts, clearContactsInbox, getContactsInbox, previewContacts, type ContactField, type ContactRow, type ContactsPreview,
} from '../../../../services/api';
import { useOptInFeature } from '../../../../hooks/useFeatureFlags';
import { ACCOUNT_NAME_CLASS, maskAccountText } from '../../../../utils/account/accountMask';
import { canImport, createsNew, hasEffect, initialState, toChoice, type RowState } from '../../../../utils/connections/contactChoices';
import { getErrorMessage } from '../../../../utils/errorHandler';
import AiBubbles from '../../../common/AiBubbles';
import BxSelect from '../../../common/BxSelect';
import { showToast } from '../../../common/Toast';
import ConnectionCard from './ConnectionCard';

const PAGE = 100;
const FIELD_LABEL: Record<ContactField, string> = { title: 'Title', email: 'E-mail', phone: 'Phone', address: 'Address' };
const HINT: Record<string, string> = { same: 'Nothing new', unclear: 'Fits more than one contact in Bublex', archived: 'Archived in Bublex' };

export default function ContactsCard({ accounts }: { accounts: Account[] }) {
  const on = useOptInFeature('contacts_import');
  const [preview, setPreview] = useState<ContactsPreview | null>(null);
  const [states, setStates] = useState<Record<string, RowState>>({});
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [fromMac, setFromMac] = useState(false);

  const adopt = useCallback((next: ContactsPreview, mac: boolean) => {
    setPreview(next);
    setFromMac(mac);
    setShown(PAGE);
    setStates(Object.fromEntries(next.contacts.map((c) => [c.key, initialState(c)])));
  }, []);

  useEffect(() => {
    if (!on) { setPreview(null); return; }
    let live = true;
    getContactsInbox().then((p) => { if (live && p) adopt(p, true); }).catch(() => undefined);
    return () => { live = false; };
  }, [on, adopt]);

  const pick = async (file?: File) => {
    if (!file) return;
    setBusy('Reading the contacts');
    setError('');
    setPreview(null);
    try { adopt(await previewContacts(file), false); } catch (e) { setError(getErrorMessage(e)); }
    setBusy('');
  };

  const close = () => {
    if (fromMac) clearContactsInbox().catch(() => undefined);
    setPreview(null);
  };

  const chosen = useMemo(() => (preview?.contacts ?? []).filter((c) => hasEffect(c, states[c.key])), [preview, states]);
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (preview?.contacts ?? []).filter((c) => !q || `${c.name} ${c.company} ${c.email}`.toLowerCase().includes(q));
  }, [preview, query]);

  const apply = async () => {
    setBusy('Importing the contacts');
    setError('');
    try {
      const r = await applyContacts(chosen.map((c) => toChoice(c, states[c.key])));
      showToast(`${r.created.length} new, ${r.updated.length} updated${r.skipped.length ? `, ${r.skipped.length} left as they were (${r.skipped.slice(0, 3).map((s) => s.name).join(', ')}${r.skipped.length > 3 ? ', …' : ''})` : ''}.`, 'success');
      close();
    } catch (e) { setError(getErrorMessage(e)); }
    setBusy('');
  };

  const set = (key: string, change: Partial<RowState>) => setStates((all) => ({ ...all, [key]: { ...all[key], ...change } }));
  const tickVisible = (value: boolean) => setStates((all) => {
    const next = { ...all };
    visible.filter(canImport).forEach((c) => { next[c.key] = { ...next[c.key], on: value }; });
    return next;
  });

  return (
    <ConnectionCard id="sc-contacts-import" flag="contacts_import" title="Contacts" icon={<Contact className="w-4 h-4" />}
      text="Customer contacts from a vCard file, or from the Contacts app with the Bublex Mac app. Nothing is sent outside and nothing is written back.">
      {!preview && !busy && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="btn btn-secondary cursor-pointer inline-flex items-center gap-2 focus-within:ring-2">
            <FileUp className="w-4 h-4" aria-hidden="true" /> Choose .vcf file…
            <input type="file" accept=".vcf,text/vcard" className="sr-only" aria-label="vCard file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void pick(f); }} />
          </label>
          <span className="text-sm text-apple-gray-600">or, in the Bublex menu of the Mac app, <strong>Import from Contacts…</strong></span>
        </div>
      )}
      {busy && <AiBubbles variant="field" label={busy} />}
      {error && <p className="mt-3 text-sm text-error" role="alert">{error}</p>}
      {preview && !busy && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-apple-gray-800" role="status">
            {fromMac && 'From the Contacts app: '}{preview.counts.new} new, {preview.counts.update} with something to add or change, {preview.counts.same} already complete.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <input className="h-10 px-3 text-sm rounded-lg border border-apple-gray-300 bg-surface flex-1 min-w-[180px]" placeholder="Search name, company or e-mail" aria-label="Search the contacts"
              value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} />
            <button type="button" className="btn btn-secondary" onClick={() => tickVisible(true)}>Tick all shown</button>
            <button type="button" className="btn btn-secondary" onClick={() => tickVisible(false)}>Untick all shown</button>
          </div>
          <ul className="max-h-96 overflow-y-auto border border-apple-gray-200 rounded-lg divide-y divide-apple-gray-100" aria-label="Contacts in this import">
            {visible.slice(0, shown).map((c) => <Row key={c.key} row={c} state={states[c.key]} accounts={accounts} onChange={(change) => set(c.key, change)} />)}
            {visible.length > shown && (
              <li className="p-2 text-center"><button type="button" className="text-sm text-primary underline" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, visible.length - shown)} more of {visible.length - shown}</button></li>
            )}
            {visible.length === 0 && <li className="p-3 text-sm text-apple-gray-600">No contact found</li>}
          </ul>
          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn btn-primary" disabled={!chosen.length} onClick={apply}>Import {chosen.length} {chosen.length === 1 ? 'contact' : 'contacts'}</button>
            <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
          </div>
        </div>
      )}
    </ConnectionCard>
  );
}

function Row({ row, state, accounts, onChange }: { row: ContactRow; state: RowState; accounts: Account[]; onChange: (change: Partial<RowState>) => void }) {
  const fills = Object.entries(row.fill) as [ContactField, string][];
  const differs = Object.entries(row.differs) as [ContactField, { from: string; to: string }][];
  const isNew = createsNew(row, state);
  const flip = (f: ContactField, on: boolean) => {
    const overwrite = on ? [...state.overwrite, f] : state.overwrite.filter((x) => x !== f);
    onChange({ overwrite, on: on || state.on });
  };
  return (
    <li className="px-3 py-2 text-sm flex items-start gap-3">
      <input type="checkbox" className="mt-1" aria-label={`Import ${row.name}`} disabled={!canImport(row)} checked={state.on} onChange={(e) => onChange({ on: e.target.checked })} />
      <div className="min-w-0 flex-1">
        <p className="text-apple-gray-900 break-words"><strong>{row.name}</strong>{[row.title, row.company].filter(Boolean).map((v) => ` · ${v}`).join('')}</p>
        <p className="text-xs text-apple-gray-600 break-words">{[row.email, row.phone].filter(Boolean).join(' · ')}</p>
        {row.status === 'update' && !row.sure && (
          <>
            <p className="text-xs text-amber-700">Same name, other e-mail address. It may be another person.</p>
            <label className="mt-1 flex items-center gap-2 text-xs text-apple-gray-700">
              <input type="checkbox" checked={!!state.asNew} onChange={(e) => onChange({ asNew: e.target.checked, on: e.target.checked })} /> Add as a new contact
            </label>
          </>
        )}
        {!isNew && fills.length > 0 && <p className="text-xs text-apple-gray-700 mt-1">Adds {fills.map(([f, v]) => `${FIELD_LABEL[f].toLowerCase()} ${v}`).join(', ')}</p>}
        {!isNew && differs.map(([f, d]) => (
          <label key={f} className="mt-1 flex items-start gap-2 text-xs text-apple-gray-700">
            <input type="checkbox" className="mt-0.5" checked={state.overwrite.includes(f)} onChange={(e) => flip(f, e.target.checked)} />
            <span className="min-w-0 break-words">{FIELD_LABEL[f]}: change {d.from} to {d.to}</span>
          </label>
        ))}
      </div>
      {isNew ? (
        <BxSelect className={`h-9 px-2 text-sm rounded-lg border border-apple-gray-300 bg-surface w-48 flex-shrink-0 ${ACCOUNT_NAME_CLASS}`} aria-label={`Account for ${row.name}`}
          value={state.accountId ?? ''} onChange={(e) => onChange({ accountId: e.target.value ? Number(e.target.value) : null, on: true })}>
          <option value="">No account</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{maskAccountText(a.name)}</option>)}
        </BxSelect>
      ) : <span className="text-xs text-apple-gray-500 flex-shrink-0">{HINT[row.status] ?? 'In Bublex'}</span>}
    </li>
  );
}
