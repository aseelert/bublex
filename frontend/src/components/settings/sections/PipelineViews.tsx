/**
 * Pipeline views for Settings, Opportunities & pipeline (Bubble only).
 * ====================================================================
 * Presentational pieces: summary tiles, filter bar, stage board, grouped list and the links panel.
 * All state and every data call stays in OpportunitiesSection.
 */
import { rowButtonProps } from '../../../utils/a11y';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { scrollCue, scrollStep, type ScrollCue } from '../../../utils/opportunity/boardScroll';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Box,
  Calendar,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  ExternalLink,
  FileText,
  Filter,
  Globe,
  LayoutGrid,
  Link as LinkIcon,
  List,
  Pencil,
  Search,
  SlidersHorizontal,
  Square,
  CheckSquare,
  Plus,
} from 'lucide-react';
import type { Account } from '../../../types';
import type { Opportunity } from '../../../services/api';
import { StatusPill } from '../../opportunities/StatusPill';
import {
  STAGES,
  daysSince,
  formatMoney,
  isStale,
  type PipelineSummary,
} from '../../../utils/opportunity/pipeline';
import { getAccountBrand } from '../../../utils/account';
import { getAccountNameClass } from '../../../utils/account/maskAccountNames';
import { detectLinkType } from '../../../utils/ui';
import BxSelect from '../../common/BxSelect';

/* ------------------------------------------------------------------ helpers */

export type LinkKind = 'salesforce' | 'box' | 'mural' | 'sharepoint' | 'other';
export const LINK_KINDS: Array<{ id: LinkKind; label: string }> = [
  { id: 'salesforce', label: 'Salesforce' },
  { id: 'box', label: 'Box' },
  { id: 'mural', label: 'Mural' },
  { id: 'sharepoint', label: 'SharePoint' },
  { id: 'other', label: 'Other links' },
];

export function kindOf(opp: Opportunity): LinkKind {
  if (opp.is_salesforce) return 'salesforce';
  const t = detectLinkType(opp.link);
  return t === 'box' || t === 'mural' || t === 'sharepoint' ? t : 'other';
}

/** Icon, colour and label of an external link, by its address. */
export function linkType(link: string): { type: string; icon: typeof Cloud; color: string } {
  switch (detectLinkType(link)) {
    case 'salesforce': return { type: 'Salesforce', icon: Cloud, color: '#00A1E0' };
    case 'box': return { type: 'Box', icon: Box, color: '#0061D5' };
    case 'sharepoint': return { type: 'SharePoint', icon: Cloud, color: '#0078D4' };
    case 'mural': return { type: 'Mural', icon: LayoutGrid, color: '#6366F1' };
    case 'monday': return { type: 'monday.com', icon: Calendar, color: '#FF3D57' };
    case 'sizing': return { type: 'Sizing', icon: SlidersHorizontal, color: '#009D9A' };
    case 'internal': return { type: 'Internal', icon: Globe, color: '#0F62FE' };
    default: return { type: 'Link', icon: ExternalLink, color: '#6B7280' };
  }
}

/** "€1.66M" per currency; the exact value is for the tooltip. */
export function compactMoney(amounts: Record<string, number>): string {
  const parts = Object.entries(amounts).map(([cur, value]) => {
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur.toUpperCase(), notation: 'compact', maximumFractionDigits: 2 }).format(value);
    } catch {
      return `${Math.round(value).toLocaleString()} ${cur}`;
    }
  });
  return parts.length ? parts.join(' + ') : '—';
}

function sumAmounts(items: Opportunity[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of items) {
    if (typeof o.amount === 'number') {
      const cur = (o.currency || 'EUR');
      out[cur] = (out[cur] ?? 0) + o.amount;
    }
  }
  return out;
}

export function checkedText(opp: Opportunity): string {
  const d = daysSince(opp.last_checked);
  if (d === null) return 'Never checked';
  if (d <= 0) return 'Checked today';
  if (d === 1) return 'Checked yesterday';
  return `Checked ${d}d ago`;
}

/** Round account icon in the account's colour. */
export function AccountDot({ account, size = 28 }: { account?: Account; size?: number }) {
  if (!account) return <span className="bx-pl-dot" style={{ width: size, height: size }} />;
  const brand = getAccountBrand(account);
  return (
    <span
      className="bx-pl-dot"
      style={{ width: size, height: size, background: brand.bgColor ? `${brand.bgColor}26` : undefined }}
      aria-hidden="true"
    >
      <brand.Icon className="w-3.5 h-3.5" style={{ color: brand.iconColor || brand.bgColor || undefined }} />
    </span>
  );
}

export interface RowCtx {
  accountById: Map<number, Account>;
  maskAccountNames: boolean;
  maskText: (text: string) => JSX.Element;
  bulkMode: boolean;
  selectedIds: Set<number>;
  onToggleSelect: (id: number) => void;
  onEdit: (opp: Opportunity) => void;
  onOpen: (opp: Opportunity) => void;
  onMarkChecked: (opp: Opportunity) => void;
  /** Days after which an open opportunity counts as not checked (activity settings, default 14). */
  staleDays?: number;
}

/** Small round icon buttons shared by cards and rows. */
function Actions({ opp, ctx }: { opp: Opportunity; ctx: RowCtx }) {
  // Same rule as the "Stale" flag on the card: every stale card can be confirmed on its own
  const stale = !opp.archived && isStale(opp, ctx.staleDays);
  return (
    <span role="presentation" className="bx-pl-acts" onClick={(e) => e.stopPropagation()}>
      {stale && (
        <button type="button" className="bx-pl-check" title="Confirm: checked today (this opportunity only)" aria-label={`Mark ${opp.title} as checked today`} onClick={() => ctx.onMarkChecked(opp)}>
          <CheckCheck className="w-3.5 h-3.5" /> <span>Checked</span>
        </button>
      )}
      <button type="button" title="Edit" aria-label="Edit" onClick={() => ctx.onEdit(opp)}>
        <Pencil className="w-3.5 h-3.5" />
      </button>
      <a href={opp.link} target="_blank" rel="noopener noreferrer" title={opp.is_salesforce ? 'Open in Salesforce' : 'Open link'} aria-label="Open link">
        <ExternalLink className="w-3.5 h-3.5" />
      </a>
    </span>
  );
}

function Select({ opp, ctx }: { opp: Opportunity; ctx: RowCtx }) {
  if (!ctx.bulkMode) return null;
  const on = ctx.selectedIds.has(opp.id);
  return (
    <button
      type="button"
      className="bx-pl-sel"
      aria-label={on ? 'Deselect' : 'Select'}
      aria-pressed={on}
      onClick={(e) => { e.stopPropagation(); ctx.onToggleSelect(opp.id); }}
    >
      {on ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
    </button>
  );
}

/* -------------------------------------------------------------------- tiles */

export function PipelineTiles({ summary, staleDays }: { summary: PipelineSummary; staleDays: number }) {
  const tile = (tone: string, label: string, value: string, sub: string, full?: string) => (
    <div className={`bx-pl-tile tone-${tone}`}>
      <span>{label}</span>
      <b title={full ?? value}>{value}</b>
      <small>{sub}</small>
    </div>
  );
  const n = (c: number) => `${c} ${c === 1 ? 'opportunity' : 'opportunities'}`;
  return (
    <div className="bx-pl-tiles">
      {tile('sky', 'Open pipeline', compactMoney(summary.open.amount), n(summary.open.count))}
      {tile('mint', 'Won', compactMoney(summary.won.amount), n(summary.won.count))}
      {tile('peach', 'Lost', compactMoney(summary.lost.amount), n(summary.lost.count))}
      {tile('butter', `Not checked in ${staleDays}+ days`, String(summary.stale), summary.stale ? 'need a look' : 'all up to date')}
    </div>
  );
}

/* ------------------------------------------------------------------ filters */

export interface FilterState {
  search: string;
  onSearch: (v: string) => void;
  accountCount: number;
  onPickAccounts: () => void;
  kinds: Set<LinkKind>;
  onToggleKind: (k: LinkKind) => void;
  stage: string;
  onStage: (v: string) => void;
  staleOnly: boolean;
  /** Label of the stale chip (default "Stale only"). */
  staleLabel?: string;
  onStaleOnly: () => void;
  showArchived: boolean;
  onArchived: () => void;
  view: 'board' | 'list';
  onView: (v: 'board' | 'list') => void;
}

export function PipelineFilters(f: FilterState) {
  const chip = (on: boolean, onClick: () => void, children: ReactNode, key?: string) => (
    <button key={key} type="button" className={`bx-pl-chip ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={onClick}>
      {children}
    </button>
  );
  return (
    <div className="bx-pl-filters">
      <div className="bx-pl-frow">
        <label className="bx-pl-search">
          <Search className="w-4 h-4" aria-hidden="true" />
          <input type="text" value={f.search} placeholder="Search title or link" aria-label="Search title or link" onChange={(e) => f.onSearch(e.target.value)} />
        </label>
        <button type="button" className="bx-pl-pick" onClick={f.onPickAccounts}>
          <span>{f.accountCount === 0 ? 'All accounts' : `${f.accountCount} selected`}</span>
          <Filter className="w-3.5 h-3.5" />
        </button>
        <div className="bx-pl-seg" role="group" aria-label="View">
          <button type="button" className={f.view === 'board' ? 'is-on' : ''} onClick={() => f.onView('board')} aria-pressed={f.view === 'board'}>
            <LayoutGrid className="w-3.5 h-3.5" /> Board
          </button>
          <button type="button" className={f.view === 'list' ? 'is-on' : ''} onClick={() => f.onView('list')} aria-pressed={f.view === 'list'}>
            <List className="w-3.5 h-3.5" /> List
          </button>
        </div>
      </div>
      <div className="bx-pl-frow">
        <div className="bx-pl-chips" role="group" aria-label="Type">
          {LINK_KINDS.map((k) => chip(f.kinds.has(k.id), () => f.onToggleKind(k.id), k.label, k.id))}
        </div>
        <span className="bx-pl-fgap" />
        <BxSelect value={f.stage} onChange={(e) => f.onStage(e.target.value)} aria-label="Stage" className="bx-pl-stagesel">
          <option value="">All stages</option>
          {STAGES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          <option value="none">No stage</option>
        </BxSelect>
        {chip(f.staleOnly, f.onStaleOnly, f.staleLabel ?? 'Stale only')}
        {chip(f.showArchived, f.onArchived, <><Archive className="w-3.5 h-3.5" /> Archived</>)}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------- board */

function BoardCard({ opp, ctx }: { opp: Opportunity; ctx: RowCtx }) {
  const account = ctx.accountById.get(opp.account_id);
  const stale = !opp.archived && isStale(opp, ctx.staleDays);
  const on = ctx.selectedIds.has(opp.id);
  return (
    <div
      className={`bx-pl-card ${stale ? 'is-stale' : ''} ${on ? 'is-selected' : ''} ${opp.archived ? 'is-archived' : ''}`}
      role="link"
      tabIndex={0}
      onClick={() => (ctx.bulkMode ? ctx.onToggleSelect(opp.id) : ctx.onOpen(opp))}
      onKeyDown={(e) => { if (e.key === 'Enter') ctx.onOpen(opp); }}
    >
      <div className="bx-pl-ctop">
        <Select opp={opp} ctx={ctx} />
        <AccountDot account={account} size={24} />
        <span className={`bx-pl-acc ${getAccountNameClass(ctx.maskAccountNames)}`}>{opp.account_name}</span>
        {stale && <span className="bx-pl-flag" title="Not checked recently">Stale</span>}
        {opp.archived && <span className="bx-pl-flag is-arch">Archived</span>}
      </div>
      <b className="bx-pl-title">{ctx.maskText(opp.title)}</b>
      <div className="bx-pl-amt">{opp.amount != null ? formatMoney(opp.amount, opp.currency) : <span className="is-none">No amount</span>}</div>
      <div className="bx-pl-cfoot">
        <span className={stale ? 'is-warn' : ''}>{checkedText(opp)}</span>
        {opp.notes_count > 0 && (
          <span className="bx-pl-notes" title={`${opp.notes_count} linked notes and activities`}>
            <FileText className="w-3 h-3" /> {opp.notes_count}
          </span>
        )}
      </div>
      {/* own row for the actions: they never sit on top of the "checked" text */}
      <div className="bx-pl-cactions"><Actions opp={opp} ctx={ctx} /></div>
    </div>
  );
}

/** Cards per stage column before "Show more" (and the step of each "Show more"). */
export const STAGE_PAGE = 10;

export function PipelineBoard({ items, ctx }: { items: Opportunity[]; ctx: RowCtx }) {
  const open = STAGES.filter((s) => s.value !== 'closed');
  const columns: Array<{ id: string; label: string; items: Opportunity[]; tone?: string }> = open.map((s) => ({
    id: s.value,
    label: s.label,
    items: items.filter((o) => o.stage === s.value),
  }));
  const unstaged = items.filter((o) => !o.stage);
  const closed = items.filter((o) => o.stage === 'closed');
  if (closed.length) columns.push({ id: 'closed', label: 'Closed', items: closed, tone: 'muted' });
  // Untracked links (no stage yet) get a lane of their own, so none of them is hidden
  if (unstaged.length) columns.push({ id: 'none', label: 'No stage', items: unstaged, tone: 'muted' });

  // long stages (100 or more opportunities) show the first ones and "Show more", so a column stays short
  const [shown, setShown] = useState<Record<string, number>>({});
  const limitOf = (id: string) => shown[id] ?? STAGE_PAGE;
  const scroller = useRef<HTMLDivElement>(null);
  const [cue, setCue] = useState<ScrollCue>({ left: false, right: false });
  const update = useCallback(() => {
    const el = scroller.current;
    if (el) setCue(scrollCue(el.scrollLeft, el.clientWidth, el.scrollWidth));
  }, []);
  useEffect(() => {
    update();
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [update, items.length]);
  const by = (dir: 1 | -1) => {
    const el = scroller.current;
    if (el) el.scrollBy({ left: dir * scrollStep(el.clientWidth), behavior: 'smooth' });
  };

  return (
    <div className={`bx-pl-boardwrap${cue.left ? ' has-left' : ''}${cue.right ? ' has-right' : ''}`}>
      <div className="bx-pl-board" role="list" aria-label="Pipeline by stage" ref={scroller} onScroll={update}>
        {columns.map((col) => {
          const sum = sumAmounts(col.items);
          return (
            <section key={col.id} className={`bx-pl-col ${col.tone ? `is-${col.tone}` : ''}`} role="listitem" data-stage={col.id}>
              <header>
                <span className="bx-pl-colname">{col.label}</span>
                <span className="bx-pl-colcount">{col.items.length}</span>
                <small title={Object.entries(sum).map(([c, v]) => formatMoney(v, c)).join(' + ')}>{compactMoney(sum)}</small>
              </header>
              <div className="bx-pl-cards">
                {col.items.length === 0 ? <p className="bx-pl-colempty">Nothing here</p> : col.items.slice(0, limitOf(col.id)).map((o) => <BoardCard key={o.id} opp={o} ctx={ctx} />)}
                {col.items.length > limitOf(col.id) && (
                  <button type="button" className="bx-pl-more" data-testid="stage-more"
                    onClick={() => setShown((s) => ({ ...s, [col.id]: limitOf(col.id) + STAGE_PAGE }))}>
                    Show {Math.min(STAGE_PAGE, col.items.length - limitOf(col.id))} more · {col.items.length - limitOf(col.id)} hidden
                  </button>
                )}
                {limitOf(col.id) > STAGE_PAGE && (
                  <button type="button" className="bx-pl-more is-less" onClick={() => setShown((s) => ({ ...s, [col.id]: STAGE_PAGE }))}>Show fewer</button>
                )}
              </div>
            </section>
          );
        })}
      </div>
      {cue.left && <button type="button" className="bx-pl-scroll is-left" aria-label="Scroll the board left" onClick={() => by(-1)}><ChevronLeft className="w-4 h-4" /></button>}
      {cue.right && <button type="button" className="bx-pl-scroll is-right" aria-label="Scroll the board right" onClick={() => by(1)}><ChevronRight className="w-4 h-4" /></button>}
    </div>
  );
}

/* -------------------------------------------------------------------- links */

export function LinksPanel({ items, ctx }: { items: Opportunity[]; ctx: RowCtx }) {
  if (items.length === 0) return null;
  return (
    <section className="bx-pl-links" aria-label="Links">
      <div className="bx-pl-sechead">
        <h3>Links</h3>
        <span className="bx-count">{items.length}</span>
        <p>Boxes, murals, SharePoint sites and other links that are not opportunities.</p>
      </div>
      <div className="bx-pl-linkgrid">
        {items.map((o) => {
          const t = linkType(o.link);
          const Ico = t.icon;
          const account = ctx.accountById.get(o.account_id);
          const on = ctx.selectedIds.has(o.id);
          return (
            <div key={o.id} className={`bx-pl-link ${on ? 'is-selected' : ''}`} {...rowButtonProps(() => { if (ctx.bulkMode) ctx.onToggleSelect(o.id); })}>
              <Select opp={o} ctx={ctx} />
              <span className="bx-pl-lico" style={{ background: `${t.color}1F`, color: t.color }}><Ico className="w-4 h-4" /></span>
              <div className="bx-pl-ltx">
                <a href={o.link} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{ctx.maskText(o.title)}</a>
                <small>
                  <AccountDot account={account} size={16} />
                  <span className={getAccountNameClass(ctx.maskAccountNames)}>{o.account_name}</span>
                  <i style={{ color: t.color, background: `${t.color}1A` }}>{t.type}</i>
                  {o.archived && <i className="is-arch">Archived</i>}
                </small>
              </div>
              {o.notes_count > 0 && <span className="bx-pl-notes"><FileText className="w-3 h-3" /> {o.notes_count}</span>}
              <span role="presentation" className="bx-pl-acts" onClick={(e) => e.stopPropagation()}>
                <button type="button" title="Edit" aria-label="Edit" onClick={() => ctx.onEdit(o)}><Pencil className="w-3.5 h-3.5" /></button>
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

/* --------------------------------------------------------------------- list */

export type ListSort = 'title' | 'account' | 'type' | 'notes' | 'amount' | 'checked';

export interface ListProps {
  groups: Array<{ account: Account; items: Opportunity[] }>;
  ctx: RowCtx;
  sortField: ListSort;
  sortDirection: 'asc' | 'desc';
  onSort: (f: ListSort) => void;
  collapsed: Set<number>;
  onToggleCollapse: (id: number) => void;
  onToggleAll: () => void;
  allCollapsed: boolean;
}

function ListRow({ opp, ctx }: { opp: Opportunity; ctx: RowCtx }) {
  const t = linkType(opp.link);
  const Ico = t.icon;
  const stale = opp.is_salesforce && !opp.archived && isStale(opp, ctx.staleDays);
  const on = ctx.selectedIds.has(opp.id);
  const go = () => {
    if (ctx.bulkMode) ctx.onToggleSelect(opp.id);
    else if (opp.is_salesforce) ctx.onOpen(opp);
    else window.open(opp.link, '_blank', 'noopener,noreferrer');
  };
  return (
    <div className={`bx-pl-row ${on ? 'is-selected' : ''}`} role="link" tabIndex={0} onClick={go} onKeyDown={(e) => { if (e.key === 'Enter') go(); }}>
      <Select opp={opp} ctx={ctx} />
      <span className="bx-pl-lico" style={{ background: `${t.color}1F`, color: t.color }}><Ico className="w-3.5 h-3.5" /></span>
      <div className="bx-pl-rtx">
        <b>{ctx.maskText(opp.title)}</b>
        <small>{opp.link}</small>
      </div>
      <span className="bx-pl-rstage">
        {opp.is_salesforce ? <StatusPill pipeline={opp} /> : <i style={{ color: t.color, background: `${t.color}1A` }}>{t.type}</i>}
        {opp.archived && <i className="is-arch">Archived</i>}
      </span>
      <span className="bx-pl-ramt">{opp.is_salesforce && opp.amount != null ? formatMoney(opp.amount, opp.currency) : ''}</span>
      <span className={`bx-pl-rchk ${stale ? 'is-warn' : ''}`}>{opp.is_salesforce ? checkedText(opp) : ''}</span>
      <span className="bx-pl-rnotes">{opp.notes_count > 0 && <><FileText className="w-3 h-3" /> {opp.notes_count}</>}</span>
      <Actions opp={opp} ctx={ctx} />
    </div>
  );
}

export function PipelineList({ groups, ctx, sortField, sortDirection, onSort, collapsed, onToggleCollapse, onToggleAll, allCollapsed }: ListProps) {
  const fields: Array<{ id: ListSort; label: string }> = [
    { id: 'account', label: 'Account' },
    { id: 'title', label: 'Title' },
    { id: 'type', label: 'Type' },
    { id: 'amount', label: 'Amount' },
    { id: 'checked', label: 'Checked' },
    { id: 'notes', label: 'Notes' },
  ];
  return (
    <section className="bx-pl-list">
      <div className="bx-pl-sort">
        <span>Sort by</span>
        {fields.map((f) => (
          <button key={f.id} type="button" className={sortField === f.id ? 'is-on' : ''} onClick={() => onSort(f.id)}>
            {f.label}
            {sortField === f.id && (sortDirection === 'asc' ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
          </button>
        ))}
        <span className="bx-pl-fgap" />
        <button type="button" className="bx-pl-plain" onClick={onToggleAll}>{allCollapsed ? 'Expand all' : 'Collapse all'}</button>
      </div>
      {groups.map(({ account, items }) => {
        const isCollapsed = collapsed.has(account.id);
        const opps = items.filter((o) => o.is_salesforce);
        const links = items.filter((o) => !o.is_salesforce);
        const sums = sumAmounts(opps.filter((o) => !o.archived && o.stage !== 'closed'));
        return (
          <div key={account.id} className="bx-pl-group">
            <button type="button" className="bx-pl-ghead" onClick={() => onToggleCollapse(account.id)} aria-expanded={!isCollapsed}>
              {isCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              <AccountDot account={account} size={32} />
              <span className="bx-pl-gname">
                <b className={getAccountNameClass(ctx.maskAccountNames)}>{account.name}</b>
                <small>{opps.length} {opps.length === 1 ? 'opportunity' : 'opportunities'} · {links.length} {links.length === 1 ? 'link' : 'links'}</small>
              </span>
              {Object.keys(sums).length > 0 && <span className="bx-pl-gsum" title="Open amount">{compactMoney(sums)}</span>}
            </button>
            {!isCollapsed && (
              <div className="bx-pl-gbody">
                {opps.length > 0 && <div className="bx-pl-subhead">Opportunities</div>}
                {opps.map((o) => <ListRow key={o.id} opp={o} ctx={ctx} />)}
                {links.length > 0 && <div className="bx-pl-subhead">Links</div>}
                {links.map((o) => <ListRow key={o.id} opp={o} ctx={ctx} />)}
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

/* -------------------------------------------------------------------- empty */

export function PipelineEmpty({ filtered, onCreate }: { filtered: boolean; onCreate: () => void }) {
  return (
    <div className="bx-pl-empty">
      <span><LinkIcon className="w-6 h-6" /></span>
      <h3>No opportunities found</h3>
      <p>{filtered ? 'Try adjusting your filters to see more results.' : 'Create your first opportunity or link to get started.'}</p>
      {!filtered && (
        <button type="button" className="bg-primary text-white" onClick={onCreate}>
          <Plus className="w-4 h-4" /> New link
        </button>
      )}
    </div>
  );
}

