/**
 * One-click fixes of the Clean-up page
 * ====================================
 * Each finding has a small control that changes the data in place with the existing APIs (note, customer,
 * person, opportunity and activity updates). `onFixed` tells the page the finding is gone; `onFail` shows why not.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, Check, Clock, ExternalLink, Link2, UserPlus } from 'lucide-react';
import {
  archiveOpportunity,
  getAccountNotes,
  getAccountPersons,
  getCustomers,
  getPersons,
  updateActionItem,
  updateCustomer,
  updateNote,
  updateOpportunity,
  updatePerson,
} from '../../services/api';
import type { CleanupFix, CleanupItem } from '../../services/api/cleanup.api';
import type { OpportunityStage } from '../../types';
import { STAGES } from '../../utils/opportunity/pipeline';
import { addDaysIso } from '../../utils/cleanup/cleanup';

export interface FixProps {
  item: CleanupItem;
  onFixed: () => void;
  onFail: (message: string) => void;
}

const reason = (err: unknown): string => {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : err instanceof Error ? err.message : 'Could not save';
};

/** Runs `job`, then reports success or the reason. */
function useRun({ onFixed, onFail }: Pick<FixProps, 'onFixed' | 'onFail'>) {
  const [busy, setBusy] = useState(false);
  const run = async (job: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await job();
      onFixed();
    } catch (err) {
      onFail(reason(err));
      setBusy(false);
    }
  };
  return { busy, run };
}

type Fix<K extends CleanupFix['kind']> = Extract<CleanupFix, { kind: K }>;

// ---------------------------------------------------------------- notes without people

interface Candidate {
  kind: 'person' | 'customer';
  id: number;
  name: string;
  title?: string | null;
  onAccount: boolean;
}

function AssignPeople({ item, onFixed, onFail }: FixProps) {
  const fix = item.fix as Fix<'assign_people'>;
  const { busy, run } = useRun({ onFixed, onFail });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [all, setAll] = useState<Candidate[] | null>(null);

  useEffect(() => {
    if (!open || all) return;
    let alive = true;
    const accountId = item.account_id;
    Promise.all([
      getPersons(),
      getCustomers(),
      accountId ? getAccountPersons(accountId).catch(() => []) : Promise.resolve([]),
      accountId ? getCustomers({ account_id: accountId }).catch(() => []) : Promise.resolve([]),
    ])
      .then(([persons, customers, accPersons, accCustomers]) => {
        if (!alive) return;
        const pIds = new Set(accPersons.map((p) => p.id));
        const cIds = new Set(accCustomers.map((c) => c.id));
        const list: Candidate[] = [
          ...persons.map((p) => ({ kind: 'person' as const, id: p.id, name: p.name, title: p.title, onAccount: pIds.has(p.id) })),
          ...customers.map((c) => ({ kind: 'customer' as const, id: c.id, name: c.name, title: c.title, onAccount: cIds.has(c.id) })),
        ];
        list.sort((a, b) => Number(b.onAccount) - Number(a.onAccount) || a.name.localeCompare(b.name));
        setAll(list);
      })
      .catch((err) => onFail(reason(err)));
    return () => { alive = false; };
  }, [open, all, item.account_id, onFail]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (all ?? []).filter((c) => !q || c.name.toLowerCase().includes(q));
    return (q ? list : list.filter((c) => c.onAccount)).slice(0, 30);
  }, [all, query]);

  const choose = (c: Candidate) =>
    run(() => updateNote(fix.note_id, c.kind === 'person' ? { assigned_person_ids: [c.id] } : { customer_ids: [c.id] }));

  return (
    <>
      <button type="button" className="cu-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} disabled={busy}>
        <UserPlus className="w-3.5 h-3.5" /> Add person
      </button>
      {open && (
        <div className="cu-pop" role="group" aria-label="Pick a person or customer">
          <input
            className="cu-input"
            placeholder={all ? 'Search people and customers' : 'Loading...'}
            value={query}
            autoFocus
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search people and customers"
          />
          <div className="cu-chips">
            {shown.map((c) => (
              <button key={`${c.kind}-${c.id}`} type="button" className={`cu-chip is-${c.kind}`} onClick={() => void choose(c)} disabled={busy}
                title={c.kind === 'customer' ? 'Customer contact' : 'Colleague'}>
                {c.name}{c.title ? <small> {c.title}</small> : null}
              </button>
            ))}
            {all && shown.length === 0 && (
              <span className="cu-none">{query ? 'No match.' : 'Nobody is on this account yet: type a name to search everyone.'}</span>
            )}
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- contacts and people: fill fields

function EditFields({ item, onFixed, onFail }: FixProps) {
  const fix = item.fix as Fix<'edit_contact'> | Fix<'edit_person'>;
  const fields: Array<'title' | 'email'> = fix.kind === 'edit_contact' ? fix.missing : ['title'];
  const { busy, run } = useRun({ onFixed, onFail });
  const [values, setValues] = useState<Record<string, string>>({});
  const filled = fields.filter((f) => (values[f] ?? '').trim());
  const save = () => {
    if (!filled.length || busy) return;
    const body = Object.fromEntries(filled.map((f) => [f, values[f].trim()]));
    void run(() => (fix.kind === 'edit_contact' ? updateCustomer(fix.customer_id, body) : updatePerson(fix.person_id, body)));
  };
  return (
    <span className="cu-inline">
      {fields.map((f) => (
        <input
          key={f}
          className="cu-input"
          type={f === 'email' ? 'email' : 'text'}
          placeholder={f === 'email' ? 'E-mail' : 'Job title'}
          aria-label={f === 'email' ? 'E-mail' : 'Job title'}
          value={values[f] ?? ''}
          onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))}
          onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
        />
      ))}
      <button type="button" className="cu-btn is-primary" onClick={save} disabled={busy || !filled.length}>
        <Check className="w-3.5 h-3.5" /> Save
      </button>
    </span>
  );
}

// ---------------------------------------------------------------- opportunity without a note

function LinkNote({ item, onFixed, onFail }: FixProps) {
  const fix = item.fix as Fix<'link_note'>;
  const { busy, run } = useRun({ onFixed, onFail });
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [notes, setNotes] = useState<Array<{ id: number; title: string }> | null>(null);

  useEffect(() => {
    if (!open || notes || !item.account_id) return;
    let alive = true;
    getAccountNotes(item.account_id, { skip: 0, limit: 60 })
      .then((rows) => alive && setNotes(rows.map((n) => ({ id: n.id, title: n.title }))))
      .catch((err) => onFail(reason(err)));
    return () => { alive = false; };
  }, [open, notes, item.account_id, onFail]);

  const shown = (notes ?? []).filter((n) => !query.trim() || n.title.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 12);
  return (
    <>
      {fix.link && <OpenLink href={fix.link} />}
      <button type="button" className="cu-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} disabled={busy}>
        <Link2 className="w-3.5 h-3.5" /> Link a note
      </button>
      <button type="button" className="cu-btn" onClick={() => void run(() => archiveOpportunity(fix.opportunity_id))} disabled={busy} title="Hide it from the lists; you can unarchive it later">
        <Archive className="w-3.5 h-3.5" /> Archive
      </button>
      {open && (
        <div className="cu-pop" role="group" aria-label="Pick a note">
          <input className="cu-input" placeholder={notes ? 'Search this account\'s notes' : 'Loading...'} value={query} autoFocus
            onChange={(e) => setQuery(e.target.value)} aria-label="Search notes" />
          <div className="cu-list">
            {shown.map((n) => (
              <button key={n.id} type="button" className="cu-pick" disabled={busy}
                onClick={() => void run(() => updateOpportunity(fix.opportunity_id, { note_ids: [n.id] }))}>
                {n.title || '(untitled)'}
              </button>
            ))}
            {notes && shown.length === 0 && <span className="cu-none">{notes.length === 0 ? 'This account has no notes yet.' : 'No match.'}</span>}
          </div>
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------- link without stage

function PickStage({ item, onFixed, onFail }: FixProps) {
  const fix = item.fix as Fix<'set_stage'>;
  const { busy, run } = useRun({ onFixed, onFail });
  return (
    <span className="cu-pills" role="group" aria-label="Pipeline stage">
      {/* Look the stage up in Salesforce first (the OI link), then pick it here */}
      {fix.link && <OpenLink href={fix.link} />}
      {STAGES.map((s) => (
        <button key={s.value} type="button" className="cu-pill" disabled={busy}
          onClick={() => void run(() => updateOpportunity(fix.opportunity_id, { stage: s.value as OpportunityStage }))}>
          {s.label}
        </button>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- overdue activity

function OverdueActivity({ item, onFixed, onFail }: FixProps) {
  const fix = item.fix as Fix<'activity'>;
  const navigate = useNavigate();
  const { busy, run } = useRun({ onFixed, onFail });
  return (
    <>
      <button type="button" className="cu-btn is-primary" disabled={busy} onClick={() => void run(() => updateActionItem(fix.activity_id, { status: 'completed' }))}>
        <Check className="w-3.5 h-3.5" /> Done
      </button>
      <button type="button" className="cu-btn" disabled={busy} title="Move the due date to one week from today"
        onClick={() => void run(() => updateActionItem(fix.activity_id, { due_date: addDaysIso(new Date(), 7) }))}>
        <Clock className="w-3.5 h-3.5" /> +1 week
      </button>
      <button type="button" className="cu-btn" onClick={() => navigate(`/activity?edit=${fix.activity_id}`)}>
        <ExternalLink className="w-3.5 h-3.5" /> Open
      </button>
    </>
  );
}

// ---------------------------------------------------------------- navigation only

function OpenFix({ item }: FixProps) {
  const navigate = useNavigate();
  const fix = item.fix;
  if (fix.kind === 'open_both') {
    return (
      <button type="button" className="cu-btn" onClick={() => navigate('/settings?section=customers')} title="Compare the contacts in Settings and delete or edit one">
        <ExternalLink className="w-3.5 h-3.5" /> Open both
      </button>
    );
  }
  if (fix.kind === 'open_note') {
    const to = item.account_id ? `/?account=${item.account_id}&note=${fix.note_id}` : '/';
    return (
      <button type="button" className="cu-btn" onClick={() => navigate(to)} title="Open the note and replace or remove the file">
        <ExternalLink className="w-3.5 h-3.5" /> Open note
      </button>
    );
  }
  return null;
}

export function FixControl(props: FixProps) {
  switch (props.item.fix.kind) {
    case 'assign_people': return <AssignPeople {...props} />;
    case 'edit_contact':
    case 'edit_person': return <EditFields {...props} />;
    case 'link_note': return <LinkNote {...props} />;
    case 'set_stage': return <PickStage {...props} />;
    case 'activity': return <OverdueActivity {...props} />;
    default: return <OpenFix {...props} />;
  }
}

/** The opportunity's own link (Salesforce OI), opened in the browser. */
function OpenLink({ href }: { href: string }) {
  const sf = /force\.com|salesforce/i.test(href);
  return (
    <a className="cu-pill cu-open" href={href} target="_blank" rel="noreferrer" title={href} onClick={(e) => e.stopPropagation()}>
      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" /> {sf ? 'Open in Salesforce' : 'Open link'}
    </a>
  );
}
