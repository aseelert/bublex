import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Archive, ArchiveRestore, ArrowRightLeft, CalendarDays, CheckCheck, CircleDot, Tag, Trash2, UserPlus, X } from 'lucide-react';
import type { Account, ActionItemStatus, Person } from '../../types';
import { countLabel } from '../../utils/selection/selection';

/**
 * BulkActionBar
 * =============
 * The floating bar of the notes and activities lists while rows are selected: count, select all in view, and the
 * bulk actions (archive, tag, assign, status, due date, move). It only collects the choice and calls back; the
 * list does the optimistic update, the API call (`POST .../bulk`) and the Undo toast. Esc clears the selection.
 * Which actions show depends on `kind`: notes have tags and no status/due date, activities the opposite.
 * Every action is shown only when its callback is given: the Archive page passes only Restore and Delete permanently.
 */
export interface BulkBarProps {
  kind: 'notes' | 'activities';
  /** Centre the bar in the window (pages without a positioned list column). */
  fixed?: boolean;
  count: number;
  allInView: boolean;
  busy: boolean;
  persons?: Person[];
  accounts?: Account[];
  tagOptions?: string[];
  /** Extra buttons that belong to the list (for notes: Merge, Stack). */
  extra?: ReactNode;
  onToggleAll: () => void;
  onClear: () => void;
  onArchive?: () => void;
  onUnarchive?: () => void;
  /** Permanent delete (the list asks first with a dialog). */
  onDelete?: () => void;
  onTag?: (tag: string, remove: boolean) => void;
  onAssign?: (personId: number, remove: boolean) => void;
  onStatus?: (status: ActionItemStatus) => void;
  onDueDate?: (due: string | null) => void;
  onMove?: (accountId: number) => void;
}

type Pop = 'tag' | 'assign' | 'status' | 'due' | 'move' | null;
const STATUSES: Array<{ key: ActionItemStatus; label: string }> = [
  { key: 'open', label: 'Open' }, { key: 'in_progress', label: 'In progress' },
  { key: 'completed', label: 'Completed' }, { key: 'cancelled', label: 'Cancelled' },
];

export default function BulkActionBar(p: BulkBarProps) {
  const [pop, setPop] = useState<Pop>(null);
  const [tag, setTag] = useState('');
  const [personId, setPersonId] = useState('');
  const [due, setDue] = useState('');
  const [accountId, setAccountId] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pop) return;
    const away = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setPop(null); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [pop]);

  const toggle = (name: Exclude<Pop, null>) => setPop((cur) => (cur === name ? null : name));
  const done = (fn: () => void) => { setPop(null); fn(); };
  const disabled = p.busy || p.count === 0;
  const btn = (name: Exclude<Pop, null>, icon: ReactNode, label: string) => (
    <button type="button" className="alc-btn" aria-expanded={pop === name} aria-haspopup="true" disabled={disabled} onClick={() => toggle(name)}>
      {icon}<span className="bulk-lbl">{label}</span>
    </button>
  );

  return (
    <div className={`nm-bar bulk-bar${p.fixed ? ' bulk-fixed' : ''}`} role="toolbar" aria-label={`Selected ${p.kind}`} ref={ref}
      onKeyDown={(e) => { if (e.key === 'Escape') { if (pop) setPop(null); else p.onClear(); e.stopPropagation(); } }}>
      <b className="bulk-count" aria-live="polite">{countLabel(p.count)}</b>
      <button type="button" className="alc-btn" onClick={p.onToggleAll} aria-pressed={p.allInView} title="Select or deselect everything shown in the list">
        <CheckCheck className="w-4 h-4" /><span className="bulk-lbl">{p.allInView ? 'Deselect all' : 'Select all'}</span>
      </button>
      {p.extra}
      {p.onArchive && (
        <button type="button" className="alc-btn" disabled={disabled} onClick={p.onArchive} title="Archive the selected rows (you can undo it)">
          <Archive className="w-4 h-4" /><span className="bulk-lbl">Archive</span>
        </button>
      )}
      {p.onUnarchive && (
        <button type="button" className="alc-btn" disabled={disabled} onClick={p.onUnarchive} title="Restore the selected archived rows">
          <ArchiveRestore className="w-4 h-4" /><span className="bulk-lbl">Restore</span>
        </button>
      )}
      {p.onTag && btn('tag', <Tag className="w-4 h-4" />, 'Tag')}
      {p.onAssign && btn('assign', <UserPlus className="w-4 h-4" />, 'Assign')}
      {p.onStatus && btn('status', <CircleDot className="w-4 h-4" />, 'Status')}
      {p.onDueDate && btn('due', <CalendarDays className="w-4 h-4" />, 'Due date')}
      {p.onMove && btn('move', <ArrowRightLeft className="w-4 h-4" />, 'Move')}
      {p.onDelete && (
        <button type="button" className="alc-btn bulk-del" disabled={disabled} onClick={p.onDelete} title="Delete the selected rows for good (asks first)">
          <Trash2 className="w-4 h-4" /><span className="bulk-lbl">Delete permanently</span>
        </button>
      )}
      <button type="button" className="nm-bar-x" onClick={p.onClear} aria-label="Clear selection (Esc)" title="Clear selection (Esc)"><X className="w-4 h-4" /></button>

      {pop && (
        <div className="bulk-pop" role="dialog" aria-label={`${pop} for the selected rows`}>
          {pop === 'tag' && (
            <>
              <input className="bulk-input" autoFocus list="bulk-tags" placeholder="Tag name" value={tag} onChange={(e) => setTag(e.target.value)} />
              <datalist id="bulk-tags">{(p.tagOptions ?? []).map((t) => <option key={t} value={t} />)}</datalist>
              <button type="button" className="alc-btn alc-btn-pri" disabled={!tag.trim()} onClick={() => done(() => p.onTag?.(tag.trim(), false))}>Add tag</button>
              <button type="button" className="alc-btn" disabled={!tag.trim()} onClick={() => done(() => p.onTag?.(tag.trim(), true))}>Remove tag</button>
            </>
          )}
          {pop === 'assign' && (
            <>
              <select className="bulk-input" autoFocus aria-label="Person" value={personId} onChange={(e) => setPersonId(e.target.value)}>
                <option value="">Choose a person…</option>
                {(p.persons ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <button type="button" className="alc-btn alc-btn-pri" disabled={!personId} onClick={() => done(() => p.onAssign?.(Number(personId), false))}>Assign</button>
              <button type="button" className="alc-btn" disabled={!personId} onClick={() => done(() => p.onAssign?.(Number(personId), true))}>Unassign</button>
            </>
          )}
          {pop === 'status' && STATUSES.map((s) => (
            <button key={s.key} type="button" className="alc-btn" onClick={() => done(() => p.onStatus?.(s.key))}>{s.label}</button>
          ))}
          {pop === 'due' && (
            <>
              <input className="bulk-input" autoFocus type="date" aria-label="Due date" value={due} onChange={(e) => setDue(e.target.value)} />
              <button type="button" className="alc-btn alc-btn-pri" disabled={!due} onClick={() => done(() => p.onDueDate?.(due))}>Set date</button>
              <button type="button" className="alc-btn" onClick={() => done(() => p.onDueDate?.(null))}>Clear date</button>
            </>
          )}
          {pop === 'move' && (
            <>
              <select className="bulk-input" autoFocus aria-label="Target account" value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                <option value="">Move to account…</option>
                {[...(p.accounts ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <button type="button" className="alc-btn alc-btn-pri" disabled={!accountId} onClick={() => done(() => p.onMove?.(Number(accountId)))}>Move</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
