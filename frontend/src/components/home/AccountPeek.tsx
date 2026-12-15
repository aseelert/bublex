/**
 * A small summary panel for an account bubble on Home: shown while you point at a bubble, beside the cloud
 * (on the side away from the bubble), at most half the card's height. Health with its reasons, the key
 * numbers (notes, open and overdue activities, open opportunities and their amount), products mentioned,
 * the latest notes and the next due activity. Notes are loaded once per account and kept for the session.
 * Sensitive notes show their title only, like everywhere else; account names keep the masking class.
 */
import { useEffect, useState } from 'react';
import { ArrowRight, CalendarClock, FileText, Lock, NotebookPen } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import { getAccountNotes } from '../../services/api/notes.api';
import type { Account, ActionItem, Note } from '../../types';
import type { Opportunity } from '../../services/api/opportunities.api';
import { HEALTH_LABEL, type AccountHealth } from '../../utils/account/accountHealth';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { formatDueShort } from '../../utils/date';

const notesCache = new Map<number, Note[]>();

export interface AccountPeekProps {
  account: Account;
  displayName: string;
  health?: AccountHealth;
  items: ActionItem[];
  opps: Opportunity[];
  products: string[];
  side: 'left' | 'right';
  maxHeight: number;
  /** Where the panel sits inside the cloud (px): right beside the hovered bubble. */
  pos?: { left: number; top: number };
  onOpen: () => void;
  onNewNote: () => void;
  onEnter: () => void;
  onLeave: () => void;
}

const isOpen = (a: ActionItem) => a.status !== 'completed' && a.status !== 'cancelled';
const isOverdue = (a: ActionItem) => isOpen(a) && !!a.due_date && new Date(`${a.due_date}T23:59:59`) < new Date();

export default function AccountPeek(p: AccountPeekProps) {
  const { account, health } = p;
  const [notes, setNotes] = useState<Note[] | null>(() => notesCache.get(account.id) ?? null);

  useEffect(() => {
    let live = true;
    const cached = notesCache.get(account.id);
    if (cached) { setNotes(cached); return; }
    setNotes(null);
    getAccountNotes(account.id, { skip: 0, limit: 3, sort: 'created', archived: false })
      .then((n) => { notesCache.set(account.id, n); if (live) setNotes(n); })
      .catch(() => { if (live) setNotes([]); });
    return () => { live = false; };
  }, [account.id]);

  const open = p.items.filter(isOpen);
  const overdue = open.filter(isOverdue);
  const next = [...open].filter((a) => a.due_date).sort((a, b) => String(a.due_date).localeCompare(String(b.due_date)))[0];
  const openOpps = p.opps.filter((o) => !o.archived && !o.outcome && o.stage && o.stage !== 'closed');
  const amount = openOpps.reduce((s, o) => s + (Number(o.amount) || 0), 0);
  const currency = openOpps.find((o) => o.currency)?.currency ?? '';
  const level = health?.level ?? 'no_data';

  return (
    <aside
      className={`bx-peek is-${p.side} h-${level}`}
      style={{ maxHeight: p.maxHeight, ...(p.pos ? { left: p.pos.left, top: p.pos.top, right: 'auto' } : {}) }}
      onMouseEnter={p.onEnter}
      onMouseLeave={p.onLeave}
      onClick={(e) => e.stopPropagation()}
      aria-label={`Summary of ${p.displayName}`}
      data-testid="account-peek"
    >
      <header className="bx-peek-h">
        <b className={ACCOUNT_NAME_CLASS}>{p.displayName}{account.is_personal && <Lock className="bx-peek-lock" aria-label="Personal account" />}</b>
        <span className="bx-peek-health">{HEALTH_LABEL[level]}{health?.score != null ? ` · ${health.score}` : ''}</span>
      </header>
      {health && health.reasons.length > 0 && <p className="bx-peek-why">{health.reasons.slice(0, 2).join(' · ')}</p>}

      <dl className="bx-peek-nums">
        <div><dt>Notes</dt><dd>{account.notes_count ?? 0}</dd></div>
        <div><dt>Open</dt><dd>{open.length}</dd></div>
        <div className={overdue.length ? 'is-bad' : ''}><dt>Overdue</dt><dd>{overdue.length}</dd></div>
        <div><dt>Opps</dt><dd>{openOpps.length}</dd></div>
      </dl>
      {amount > 0 && <p className="bx-peek-line">Pipeline <b>{amount >= 1000 ? `${Math.round(amount / 1000).toLocaleString()}k` : amount.toLocaleString()} {currency}</b></p>}
      {account.last_note_activity && <p className="bx-peek-line">Last note <b>{formatDueShort(account.last_note_activity.slice(0, 10))}</b></p>}

      {p.products.length > 0 && (
        <div className="bx-peek-chips" aria-label="Products mentioned">
          {p.products.slice(0, 5).map((n) => <span key={n}>{n}</span>)}
        </div>
      )}

      {next && (
        <p className="bx-peek-next"><CalendarClock aria-hidden="true" /><span><b>{next.title}</b><small>due {formatDueShort(next.due_date ?? undefined)}</small></span></p>
      )}

      <div className="bx-peek-notes">
        {notes === null ? <AiBubbles variant="field" label="Loading notes" /> : notes.length === 0 ? <p className="bx-peek-none">No notes yet.</p> : (
          <ul>
            {notes.map((n) => (
              <li key={n.id}><FileText aria-hidden="true" /><span>{n.title}</span><small>{formatDueShort((n.due_date ?? n.created_at)?.slice(0, 10))}</small></li>
            ))}
          </ul>
        )}
      </div>

      <footer className="bx-peek-f">
        <button type="button" className="bx-peek-pri" onClick={p.onOpen}>Open account<ArrowRight aria-hidden="true" /></button>
        <button type="button" onClick={p.onNewNote}><NotebookPen aria-hidden="true" />New note</button>
      </footer>
    </aside>
  );
}
