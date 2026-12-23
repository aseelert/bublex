/**
 * The rows of one archive tab, grouped by month under sticky headers (folding per month), with a checkbox per
 * row for notes and activities. It only renders and calls back; ArchiveSection loads, pages and acts.
 */
import { ArchiveRestore, ChevronDown, Eraser, Lock, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type {
  ArchiveAccountItem, ArchiveActivityItem, ArchiveClusterItem, ArchiveItem, ArchiveListKind, ArchiveNamedItem, ArchiveNoteItem,
} from '../../../../services/api';
import { ACCOUNT_NAME_CLASS } from '../../../../utils/account/accountMask';
import { contentSummary } from '../../../../utils/account/archivePlan';
import { dateLine, groupByMonth, monthLabel } from '../../../../utils/archive/archiveView';
import { PersonalLock } from '../../../common/IncludePrivateChip';

export interface ArchiveListProps {
  kind: ArchiveListKind;
  items: ArchiveItem[];
  /** Month groups (newest/oldest sort) or one plain list (A-Z). */
  grouped: boolean;
  /** Rows per month for the current filters (all pages), from the server. */
  monthCounts: Record<string, number>;
  collapsed: ReadonlySet<string>;
  onToggleMonth: (month: string) => void;
  selectable: boolean;
  selected: ReadonlySet<number>;
  onToggleRow: (id: number) => void;
  onToggleRows: (ids: number[], on: boolean) => void;
  busy: ReadonlySet<number>;
  onRestore: (item: ArchiveItem) => void;
  onDelete: (item: ArchiveItem) => void;
  /** Accounts: the archive/remove content/delete dialog. */
  onLifecycle: (item: ArchiveAccountItem) => void;
}

const statusLabel = (s: string | null): string => (s ? s.replace('_', ' ') : '');

function RowText({ kind, item }: { kind: ArchiveListKind; item: ArchiveItem }) {
  if (kind === 'notes' || kind === 'deleted') {
    const n = item as ArchiveNoteItem;
    return (
      <>
        <div className="arc-name">{kind === 'notes' ? <Link to={`/?account=${n.account_id}&note=${n.id}`}>{n.title}</Link> : n.title}</div>
        <div className="arc-sub">
          <span className={ACCOUNT_NAME_CLASS}>{n.account_name}</span>{n.account_is_personal && <PersonalLock className="arc-lock" />}
          <span className="arc-dot" aria-hidden="true">·</span>
          <span title={kind === 'notes' ? 'Bublex does not record when a note was archived; this is its last change.' : undefined}>{dateLine(n)}</span>
          {n.is_sensitive && <span className="arc-pill"><Lock className="w-3 h-3" aria-hidden="true" /> Sensitive</span>}
        </div>
      </>
    );
  }
  if (kind === 'activities') {
    const a = item as ArchiveActivityItem;
    return (
      <>
        <div className="arc-name">{a.title}</div>
        <div className="arc-sub">
          {a.account_name ? <span className={ACCOUNT_NAME_CLASS}>{a.account_name}</span> : 'No account'}
          {a.account_is_personal && <PersonalLock className="arc-lock" />}
          <span className="arc-dot" aria-hidden="true">·</span>
          {dateLine(a)}{a.date_kind === 'archived' ? (a.archived_by === 'auto' ? ' automatically' : ' by you') : ''}
          {a.status && <span className="arc-pill">{statusLabel(a.status)}</span>}
        </div>
      </>
    );
  }
  if (kind === 'accounts') {
    const a = item as ArchiveAccountItem;
    return (
      <>
        <div className="arc-name"><span className={ACCOUNT_NAME_CLASS}>{a.name}</span>{a.is_personal && <PersonalLock className="arc-lock" />}</div>
        <div className="arc-sub">{dateLine(a)}<span className="arc-dot" aria-hidden="true">·</span>{contentSummary(a.counts)}</div>
      </>
    );
  }
  if (kind === 'clusters') {
    const c = item as ArchiveClusterItem;
    const names = c.accounts.map((a) => a.name).join(', ');
    return (
      <>
        <div className="arc-name">{c.name}</div>
        <div className="arc-sub">
          {dateLine(c)}<span className="arc-dot" aria-hidden="true">·</span>
          <span className={ACCOUNT_NAME_CLASS} title={names}>{c.account_count} account{c.account_count === 1 ? '' : 's'}</span>
        </div>
      </>
    );
  }
  const p = item as ArchiveNamedItem;
  return (
    <>
      <div className="arc-name">{p.name}</div>
      <div className="arc-sub">{dateLine(p)}</div>
    </>
  );
}

const titleOf = (item: ArchiveItem): string => ('title' in item ? item.title : (item as ArchiveNamedItem).name);

export default function ArchiveList(p: ArchiveListProps) {
  const groups: Array<[string, ArchiveItem[]]> = p.grouped ? groupByMonth(p.items, (r) => r.date) : [['all', p.items]];

  const row = (item: ArchiveItem) => {
    const busy = p.busy.has(item.id);
    const checked = p.selected.has(item.id);
    const name = titleOf(item);
    return (
      <li key={item.id} className={`arc-row${checked ? ' is-sel' : ''}`} data-testid="archive-row">
        {p.selectable && (
          <input type="checkbox" className="arc-check" checked={checked} onChange={() => p.onToggleRow(item.id)} aria-label={`Select ${name}`} />
        )}
        <div className="arc-main"><RowText kind={p.kind} item={item} /></div>
        <div className="arc-btns">
          <button type="button" className="arc-act arc-act-pri" disabled={busy} onClick={() => p.onRestore(item)} title="Restore it exactly as it was">
            <ArchiveRestore className="w-4 h-4" aria-hidden="true" /> Restore
          </button>
          {p.kind === 'accounts' ? (
            <button type="button" className="arc-act" disabled={busy} onClick={() => p.onLifecycle(item as ArchiveAccountItem)}
              title="Remove the content or delete the account permanently" aria-label={`Remove content or delete ${name}`}>
              <Eraser className="w-4 h-4" aria-hidden="true" /> Remove…
            </button>
          ) : (
            <button type="button" className="arc-act arc-act-icon" disabled={busy} onClick={() => p.onDelete(item)}
              title="Delete permanently" aria-label={`Delete ${name} permanently`}>
              <Trash2 className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </li>
    );
  };

  return (
    <div className="arc-months">
      {groups.map(([month, rows]) => {
        if (!p.grouped) return <ul key={month} className="arc-list">{rows.map(row)}</ul>;
        const isCollapsed = p.collapsed.has(month);
        const ids = rows.map((r) => r.id);
        const allOn = p.selectable && ids.length > 0 && ids.every((id) => p.selected.has(id));
        const total = p.monthCounts[month] ?? rows.length;
        return (
          <section key={month} className="arc-month" aria-label={monthLabel(month)}>
            <div className="arc-month-h">
              {p.selectable && (
                <input type="checkbox" className="arc-check" checked={allOn} onChange={() => p.onToggleRows(ids, !allOn)}
                  aria-label={`Select the ${ids.length} shown rows of ${monthLabel(month)}`} />
              )}
              <button type="button" className="arc-month-btn" aria-expanded={!isCollapsed} onClick={() => p.onToggleMonth(month)}>
                <ChevronDown className={`w-4 h-4 arc-chev${isCollapsed ? ' is-folded' : ''}`} aria-hidden="true" />
                <span className="arc-month-l">{monthLabel(month)}</span>
                <span className="bx-count" title={total > rows.length ? `${rows.length} of ${total} shown` : undefined}>
                  {total > rows.length ? `${rows.length} of ${total}` : total}
                </span>
              </button>
            </div>
            {!isCollapsed && <ul className="arc-list">{rows.map(row)}</ul>}
          </section>
        );
      })}
    </div>
  );
}
