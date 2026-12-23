/**
 * LinkedInContactsPanel
 * =====================
 *
 * Left column of the Bubble LinkedIn outreach page: search, filter chips and the
 * contact rows. "+ Add contact" opens a sheet with two tabs: "From the account" lists the
 * account's customer contacts that are not tracked yet (tick several, add them at once) and
 * "New person" adds someone by hand.
 */
import { useMemo, useState } from 'react';
import { Check, Linkedin, Plus, Search, X } from 'lucide-react';
import type { CustomerWithAccounts } from '../../types';
import type { LinkedInContact } from '../../services/api/linkedin.api';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { isDarkMode, pastelAvatar } from '../../utils/bubbleAvatar';
import { CONTACT_FILTERS, countByFilter, filterContacts, followUpText, initials, normalizeUrl, type ContactFilter } from './linkedinLogic';
import { STATUS_TONE } from './linkedinStatus';

interface DraftContact { name: string; title: string; linkedin_url: string; customer_id: number | null }
const EMPTY: DraftContact = { name: '', title: '', linkedin_url: '', customer_id: null };

interface Props {
  contacts: LinkedInContact[];
  customers: CustomerWithAccounts[];
  selectedId: number | null;
  busy: boolean;
  onSelect: (c: LinkedInContact | null) => void;
  onAdd: (draft: DraftContact) => Promise<boolean>;
}

export default function LinkedInContactsPanel({ contacts, customers, selectedId, busy, onSelect, onAdd }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ContactFilter>('all');
  const [sheet, setSheet] = useState(false);

  const counts = useMemo(() => countByFilter(contacts), [contacts]);
  const visible = useMemo(() => filterContacts(contacts, { query, filter }), [contacts, query, filter]);

  return (
    <aside className="bx-lx-col bx-lx-contacts" aria-label="LinkedIn contacts">
      <div className="bx-lx-colhead">
        <h2>Contacts <span className="bx-lx-count">{contacts.length}</span></h2>
        <button type="button" className="bx-lx-btn is-dark is-sm" onClick={() => setSheet(true)}>
          <Plus className="w-3.5 h-3.5" /> Add contact
        </button>
      </div>

      <label className="bx-lx-search is-compact">
        <Search className="w-4 h-4" />
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search contacts" aria-label="Search contacts" />
      </label>

      <div className="bx-lx-chips" role="group" aria-label="Filter contacts">
        {CONTACT_FILTERS.filter(f => f.id !== 'due' || counts.due > 0 || filter === 'due').map(f => (
          <button key={f.id} type="button" className={`bx-lx-chip${filter === f.id ? ' is-on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
            {f.label} <em>{counts[f.id]}</em>
          </button>
        ))}
      </div>

      <div className="bx-lx-list">
        {visible.length === 0 && (
          <p className="bx-lx-empty">
            {contacts.length === 0
              ? 'No contacts yet. Add the first person you want to reach.'
              : 'No contact matches this filter.'}
          </p>
        )}
        {visible.map(c => {
          const st = STATUS_TONE[c.status ?? 'todo'];
          const on = c.id === selectedId;
          return (
            <div
              key={c.id}
              role="button"
              tabIndex={0}
              aria-pressed={on}
              className={`bx-lx-row${on ? ' is-on' : ''}`}
              onClick={() => onSelect(on ? null : c)}
              onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(on ? null : c); } }}
            >
              <span className="bx-lx-av" style={pastelAvatar(c.name, isDarkMode())}>{initials(c.name)}</span>
              <span className="bx-lx-row-t">
                <b>{c.name}</b>
                <small>{c.title || 'No title yet'}</small>
                {c.follow_up && <span className={`bx-lx-due-why is-${c.follow_up.reason}`}>{followUpText(c.follow_up)}</span>}
              </span>
              <span className="bx-lx-row-r">
                <span className={`bx-lx-status is-${st.tone}`}>{st.label}</span>
                {c.linkedin_url && (
                  <a
                    href={normalizeUrl(c.linkedin_url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="bx-lx-ico"
                    title="Open LinkedIn profile"
                    aria-label={`Open LinkedIn profile of ${c.name}`}
                    onClick={e => e.stopPropagation()}
                  >
                    <Linkedin className="w-3.5 h-3.5" />
                  </a>
                )}
              </span>
            </div>
          );
        })}
      </div>

      {sheet && (
        <AddContactSheet
          contacts={contacts}
          customers={customers}
          busy={busy}
          onClose={() => setSheet(false)}
          onAdd={async d => { const ok = await onAdd(d); if (ok) setSheet(false); return ok; }}
          onAddMany={async list => {
            let added = 0;
            for (const d of list) if (await onAdd(d)) added += 1;
            if (added === list.length) setSheet(false);
            return added;
          }}
        />
      )}
    </aside>
  );
}

/** Account contacts that are not tracked yet, filtered by a search text. Exported for tests. */
export function untrackedCustomers(customers: CustomerWithAccounts[], contacts: Pick<LinkedInContact, 'customer_id' | 'name'>[], query = ''): CustomerWithAccounts[] {
  const trackedIds = new Set(contacts.map(c => c.customer_id).filter(Boolean));
  const trackedNames = new Set(contacts.map(c => c.name.trim().toLowerCase()));
  const q = query.trim().toLowerCase();
  return customers
    .filter(c => !trackedIds.has(c.id) && !trackedNames.has(c.name.trim().toLowerCase()))
    .filter(c => !q || c.name.toLowerCase().includes(q) || (c.title ?? '').toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function AddContactSheet({ contacts, customers, busy, onClose, onAdd, onAddMany }: {
  contacts: LinkedInContact[];
  customers: CustomerWithAccounts[];
  busy: boolean;
  onClose: () => void;
  onAdd: (d: DraftContact) => Promise<boolean>;
  onAddMany: (list: DraftContact[]) => Promise<number>;
}) {
  const available = useMemo(() => untrackedCustomers(customers, contacts), [customers, contacts]);
  const [tab, setTab] = useState<'account' | 'new'>(() => (available.length > 0 ? 'account' : 'new'));
  const [draft, setDraft] = useState<DraftContact>(EMPTY);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<Set<number>>(new Set());
  useEscapeClose(onClose);

  const shown = useMemo(() => untrackedCustomers(customers, contacts, query), [customers, contacts, query]);
  const tracked = customers.length - available.length;
  const toggle = (id: number) => setPicked(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const allShownPicked = shown.length > 0 && shown.every(c => picked.has(c.id));

  const submit = () => {
    if (busy) return;
    if (tab === 'account') {
      const list = available.filter(c => picked.has(c.id)).map(c => ({ name: c.name, title: c.title ?? '', linkedin_url: '', customer_id: c.id }));
      if (list.length) void onAddMany(list);
    } else if (draft.name.trim()) {
      void onAdd(draft);
    }
  };

  return (
    <div role="presentation" className="bx-lx-sheet-bg" onClick={onClose}>
      <form
        className="bx-lx-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Add contact"
        onClick={e => e.stopPropagation()}
        onSubmit={e => { e.preventDefault(); submit(); }}
      >
        <div className="bx-lx-sheet-h">
          <h3>Add contacts</h3>
          <button type="button" className="bx-lx-ico is-lg" onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <p className="bx-lx-sheet-p">Track people you want to reach on LinkedIn: pick contacts this account already has, or add someone new.</p>

        <div className="bx-lx-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'account'} className={tab === 'account' ? 'is-on' : ''} onClick={() => setTab('account')}>
            From the account <em>{available.length}</em>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'new'} className={tab === 'new' ? 'is-on' : ''} onClick={() => setTab('new')}>
            New person
          </button>
        </div>

        {tab === 'account' ? (
          <>
            {available.length === 0 ? (
              <p className="bx-lx-empty">
                {customers.length === 0 ? 'This account has no customer contacts yet.' : 'Every customer contact of this account is already tracked here.'}
              </p>
            ) : (
              <>
                {available.length > 6 && (
                  <label className="bx-lx-field">
                    <span className="sr-only">Search contacts</span>
                    <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="Search by name or title" />
                  </label>
                )}
                <div className="bx-lx-pickhead">
                  <small>{picked.size > 0 ? `${picked.size} selected` : 'Tick the people to add'}{tracked > 0 ? ` · ${tracked} already tracked` : ''}</small>
                  {shown.length > 1 && (
                    <button type="button" onClick={() => setPicked(prev => {
                      const next = new Set(prev);
                      shown.forEach(c => (allShownPicked ? next.delete(c.id) : next.add(c.id)));
                      return next;
                    })}>{allShownPicked ? 'Clear' : 'Select all'}</button>
                  )}
                </div>
                <ul className="bx-lx-picklist">
                  {shown.map(c => {
                    const on = picked.has(c.id);
                    return (
                      <li key={c.id}>
                        <button type="button" className={on ? 'is-on' : ''} onClick={() => toggle(c.id)} aria-pressed={on}>
                          <span className="bx-lx-pick-box">{on && <Check className="w-3 h-3" />}</span>
                          <span className="bx-lx-pick-av" style={pastelAvatar(c.name, isDarkMode())}>{initials(c.name)}</span>
                          <span className="bx-lx-pick-t"><b>{c.name}</b>{c.title && <i>{c.title}</i>}</span>
                        </button>
                      </li>
                    );
                  })}
                  {shown.length === 0 && <li className="bx-lx-empty">Nobody matches "{query}".</li>}
                </ul>
              </>
            )}
          </>
        ) : (
          <>
            <label className="bx-lx-field">
              <span>Name</span>
              <input autoFocus value={draft.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value, customer_id: null }))} placeholder="e.g. Priya Nair" />
            </label>
            <label className="bx-lx-field">
              <span>Title</span>
              <input value={draft.title} onChange={e => setDraft(d => ({ ...d, title: e.target.value }))} placeholder="e.g. Head of Data" />
            </label>
            <label className="bx-lx-field">
              <span>LinkedIn profile</span>
              <input value={draft.linkedin_url} onChange={e => setDraft(d => ({ ...d, linkedin_url: e.target.value }))} placeholder="linkedin.com/in/…" />
            </label>
          </>
        )}

        <div className="bx-lx-sheet-f">
          <button type="button" className="bx-lx-btn" onClick={onClose}>Cancel</button>
          {tab === 'account' ? (
            <button type="submit" className="bx-lx-btn is-acc" disabled={picked.size === 0 || busy}>
              {picked.size > 1 ? `Add ${picked.size} contacts` : 'Add contact'}
            </button>
          ) : (
            <button type="submit" className="bx-lx-btn is-acc" disabled={!draft.name.trim() || busy}>Add contact</button>
          )}
        </div>
      </form>
    </div>
  );
}
