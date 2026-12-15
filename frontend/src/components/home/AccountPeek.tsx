/**
 * A small summary panel for an account bubble on Home: shown while you point at a bubble, beside the cloud
 * (on the side away from the bubble), at most half the card's height. Health with its reasons, the key
 * numbers (notes, open and overdue activities, open opportunities and their amount), products mentioned,
 * the latest notes and the next due activity. Notes are loaded once per account and kept for the session.
 * Sensitive notes show their title only, like everywhere else; account names keep the masking class.
 */
import { useEffect, useState } from 'react';
import { ArrowRight, CalendarClock, FileText, Lock, MoonStar, NotebookPen, Target } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import { getAccountNotes } from '../../services/api/notes.api';
import type { Account, ActionItem, Note } from '../../types';
import type { Opportunity } from '../../services/api/opportunities.api';
import { HEALTH_LABEL, type AccountHealth } from '../../utils/account/accountHealth';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { formatDueShort } from '../../utils/date';
import { shortMoney } from '../../utils/home/cardViews';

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
  /** Go to an address inside Bublex (each item of the panel jumps to where it lives). */
  go: (path: string) => void;
  onNewNote: () => void;
  /** Open the health menu (level, snooze, rhythm) at this screen position. */
  onHealth: (x: number, y: number) => void;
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

  const go = p.go;
  const topOpps = [...openOpps].sort((x, y) => (Number(y.amount) || 0) - (Number(x.amount) || 0)).slice(0, 2);

  // Order by what you act on first: who and how healthy, the numbers, what is due, the latest notes,
  // the open deals, then products and the reasons. Everything jumps to where it lives.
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
        <button type="button" className={`bx-peek-name ${ACCOUNT_NAME_CLASS}`} onClick={p.onOpen} title="Open the account">
          {p.displayName}{account.is_personal && <Lock className="bx-peek-lock" aria-label="Personal account" />}
        </button>
        <button type="button" className="bx-peek-health" title={`${health?.reasons.join(' · ') || 'Health'}: click to set the level or snooze`}
          onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); p.onHealth(r.left, r.bottom + 6); }}>
          {HEALTH_LABEL[level]}{health?.score != null ? ` · ${health.score}` : ''}
        </button>
      </header>

      <div className="bx-peek-body">
      <div className="bx-peek-nums">
        <button type="button" onClick={p.onOpen} title="Open the notes"><span>Notes</span><b>{account.notes_count ?? 0}</b></button>
        <button type="button" onClick={() => go(`/activity?account=${account.id}`)} title="Open activities of this account"><span>Open</span><b>{open.length}</b></button>
        <button type="button" className={overdue.length ? 'is-bad' : ''} onClick={() => go(`/activity?account=${account.id}`)} title="Open activities of this account"><span>Overdue</span><b>{overdue.length}</b></button>
        <button type="button" onClick={() => go(`/accounts/${account.id}`)} title="Opportunities on the account page"><span>Opps</span><b>{openOpps.length}</b></button>
      </div>

      {next && (
        <button type="button" className="bx-peek-next" onClick={() => go(`/activity?activity=${next.id}`)} title="Open this activity">
          <CalendarClock aria-hidden="true" /><span><b>{next.title}</b><small>due {formatDueShort(next.due_date ?? undefined)}</small></span>
        </button>
      )}

      <div className="bx-peek-notes">
        <p className="bx-peek-lbl">Latest notes{account.last_note_activity ? ` · last ${formatDueShort(account.last_note_activity.slice(0, 10))}` : ''}</p>
        {notes === null ? <AiBubbles variant="field" label="Loading notes" /> : notes.length === 0 ? <p className="bx-peek-none">No notes yet.</p> : (
          <ul>
            {notes.map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => go(`/?account=${account.id}&note=${n.id}`)} title="Open this note">
                  <FileText aria-hidden="true" /><span>{n.title}</span><small>{formatDueShort((n.due_date ?? n.created_at)?.slice(0, 10))}</small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {topOpps.length > 0 && (
        <div className="bx-peek-opps">
          <p className="bx-peek-lbl">Open opportunities{amount > 0 ? ` · ${shortMoney(amount, currency)}` : ''}</p>
          {topOpps.map((o) => (
            <button key={o.id} type="button" onClick={() => go(`/accounts/${account.id}`)} title="Open on the account page">
              <Target aria-hidden="true" /><span>{o.title}</span>{Number(o.amount) > 0 && <small>{shortMoney(Number(o.amount), o.currency)}</small>}
            </button>
          ))}
        </div>
      )}

      {p.products.length > 0 && (
        <div className="bx-peek-chips" aria-label="Products mentioned">
          {p.products.slice(0, 5).map((n) => <button key={n} type="button" onClick={() => go('/statistics?tab=products')} title="Products in Statistics">{n}</button>)}
        </div>
      )}
      {health && health.reasons.length > 0 && <p className="bx-peek-why">{health.reasons.slice(0, 2).join(' · ')}</p>}
      </div>

      <footer className="bx-peek-f">
        <button type="button" className="bx-peek-pri" onClick={p.onOpen}>Open account<ArrowRight aria-hidden="true" /></button>
        <button type="button" onClick={p.onNewNote}><NotebookPen aria-hidden="true" />New note</button>
        <button type="button" onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); p.onHealth(r.left, r.top - 8); }} title="Set the health level or snooze this account"><MoonStar aria-hidden="true" />Snooze</button>
      </footer>
    </aside>
  );
}
