/**
 * Settings -> Archive: everything that was archived, one kind per tab (notes, activities, accounts, people,
 * customer contacts, groups) with counts. Built for thousands of rows: the server filters and pages
 * (GET /api/archive?kind=..., 50 rows at a time with "Show more"), rows are grouped by month under sticky,
 * foldable headers, and notes and activities can be selected to restore (with Undo) or delete for good
 * (asks first) in one go. For an archived account you can also remove just its content and keep the account.
 * The last tab, Recently deleted, holds deleted notes (services/note_bin.py): restore them or delete them for good.
 * It shows while the feature `recently_deleted` is on or something is still in it.
 * `?tab=notes|activities|accounts|people|contacts|clusters|deleted` in the address opens that tab.
 */
import AiBubbles from '../../common/AiBubbles';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Search, Trash2, X } from 'lucide-react';
import {
  archiveEntity, bulkActionItems, bulkNotes, deleteArchived, deleteCluster, deleteCustomer, deletePerson,
  getArchiveCounts, getArchivePage, restoreEntity,
  type ArchiveAccountItem, type ArchiveCounts, type ArchiveFacets, type ArchiveItem, type ArchiveKind, type ArchiveListKind,
  type ArchiveNamedItem,
} from '../../../services/api';
import { SectionHeader } from './SectionHeader';
import AccountLifecycleDialog from '../../account-page/AccountLifecycleDialog';
import ModalDialog from '../../common/ModalDialog';
import BulkActionBar from '../../common/BulkActionBar';
import IncludePrivateChip from '../../common/IncludePrivateChip';
import { showToast } from '../../common/Toast';
import { showUndoToast } from '../../common/UndoToast';
import { archiveNote, deleteNote, restoreDeletedNotes, unarchiveNote } from '../../../services/api/notes.api';
import { archiveActionItem, deleteActionItem, unarchiveActionItem } from '../../../services/api/action-items.api';
import { maskAccountText } from '../../../utils/account/accountMask';
import { useFeatureFlags } from '../../../hooks/useFeatureFlags';
import { useIncludePrivate } from '../../../hooks/useIncludePrivate';
import {
  ARCHIVE_TABS, BULK_MAX, bulkKindOf, buildArchiveQuery, chunkIds, defaultTab, EMPTY_FILTERS, hasFilters, monthLabel, PAGE_SIZE, rowCountLabel, yearsOf,
  type ArchiveFilterState,
} from '../../../utils/archive/archiveView';
import ArchiveList from './archive/ArchiveList';

interface ArchiveSectionProps {
  /** Called after something was restored or deleted, so the parent can reload its lists. */
  onChanged?: () => void;
}

/** Entity kinds of the tabs -> the archive/restore API kind. */
const ENTITY: Partial<Record<ArchiveListKind, ArchiveKind>> = { accounts: 'account', people: 'person', contacts: 'customer', clusters: 'cluster' };
const ENTITY_LABEL: Record<ArchiveListKind, string> = {
  notes: 'Note', activities: 'Activity', accounts: 'Account', people: 'Person', contacts: 'Customer contact', clusters: 'Group', deleted: 'Note',
};
const EMPTY_TEXT: Record<ArchiveListKind, string> = {
  notes: 'No archived notes.', activities: 'No archived activities.', accounts: 'No archived accounts.',
  people: 'No archived people.', contacts: 'No archived customer contacts.', clusters: 'No archived groups.',
  deleted: 'No deleted notes.',
};
/** Settings search cards point at these ids (settingsSearch.ts). */
const SEARCH_ID: Partial<Record<ArchiveListKind, string>> = {
  notes: 'sc-archived-notes', activities: 'sc-archived-activities', accounts: 'sc-archived-accounts', deleted: 'sc-recently-deleted',
};

const titleOf = (item: ArchiveItem): string => ('title' in item ? item.title : (item as ArchiveNamedItem).name);
const fmt = (n: number) => n.toLocaleString('en-US');
const tabFromAddress = (): ArchiveListKind | null => {
  const value = new URLSearchParams(window.location.search).get('tab');
  return ARCHIVE_TABS.some((t) => t.kind === value) ? (value as ArchiveListKind) : null;
};

export function ArchiveSection({ onChanged }: ArchiveSectionProps) {
  const [includePrivate, setIncludePrivate] = useIncludePrivate('archive');
  const [tab, setTab] = useState<ArchiveListKind | null>(tabFromAddress);
  const [filters, setFilters] = useState<ArchiveFilterState>(EMPTY_FILTERS);
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<ArchiveItem[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<ArchiveCounts | null>(null);
  const [facets, setFacets] = useState<ArchiveFacets | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState<Set<number>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [lifecycle, setLifecycle] = useState<{ id: number; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ArchiveItem | null>(null);
  /** The rows the "delete permanently" question is about. */
  const [confirmBulkDelete, setConfirmBulkDelete] = useState<number[] | null>(null);
  const binEnabled = useFeatureFlags()('recently_deleted');
  const seq = useRef(0);

  const f = useMemo(() => ({ ...filters, includePrivate }), [filters, includePrivate]);

  // Search: typed text goes to the server after a short pause
  useEffect(() => {
    const t = window.setTimeout(() => setFilters((cur) => (cur.q === search ? cur : { ...cur, q: search })), 250);
    return () => window.clearTimeout(t);
  }, [search]);

  // First visit: the counts decide the tab (the first one that has something in it)
  useEffect(() => {
    if (tab) return;
    let live = true;
    getArchiveCounts(includePrivate)
      .then((c) => { if (live) { setCounts(c); setTab(defaultTab(c)); } })
      .catch(() => { if (live) { setError('Could not load the archive.'); setLoading(false); } });
    return () => { live = false; };
  }, [tab, includePrivate]);

  const load = useCallback(async (kind: ArchiveListKind, state: ArchiveFilterState) => {
    const mine = ++seq.current;
    setLoading(true);
    try {
      const page = await getArchivePage(buildArchiveQuery(kind, state, 0, PAGE_SIZE));
      if (mine !== seq.current) return;
      setItems(page.items);
      setTotal(page.total);
      setCounts(page.counts);
      setFacets(page.facets ?? null);
      setError('');
    } catch (e) {
      if (mine !== seq.current) return;
      console.error('Archive load failed', e);
      setError('Could not load the archive.');
    }
    if (mine === seq.current) setLoading(false);
  }, []);

  useEffect(() => {
    if (!tab) return;
    setSelected(new Set());
    void load(tab, f);
  }, [tab, f, load]);

  const reload = useCallback(() => { if (tab) void load(tab, f); }, [tab, f, load]);

  const loadMore = async () => {
    if (!tab) return;
    const mine = seq.current;
    setLoadingMore(true);
    try {
      const page = await getArchivePage(buildArchiveQuery(tab, f, items.length, PAGE_SIZE));
      if (mine === seq.current) {
        setItems((cur) => {
          const have = new Set(cur.map((r) => r.id));
          return [...cur, ...page.items.filter((r) => !have.has(r.id))];
        });
        setTotal(page.total);
        setCounts(page.counts);
      }
    } catch {
      showToast('Could not load more. Try again.', 'error');
    }
    setLoadingMore(false);
  };

  /** Rows went away (restored or deleted): drop them at once, then refresh totals, counts and month numbers quietly. */
  const removed = useCallback(async (ids: number[]) => {
    if (!tab || ids.length === 0) return;
    const gone = new Set(ids);
    setItems((cur) => cur.filter((r) => !gone.has(r.id)));
    setSelected((cur) => new Set([...cur].filter((id) => !gone.has(id))));
    setTotal((t) => Math.max(0, t - ids.length));
    onChanged?.();
    try {
      const fresh = await getArchivePage(buildArchiveQuery(tab, f, 0, 1));
      setTotal(fresh.total);
      setCounts(fresh.counts);
      setFacets(fresh.facets ?? null);
    } catch { /* the numbers stay as they are */ }
  }, [tab, f, onChanged]);

  const afterUndo = useCallback(() => { reload(); onChanged?.(); }, [reload, onChanged]);

  const setRowBusy = (id: number, on: boolean) => setBusy((cur) => {
    const next = new Set(cur);
    if (on) next.add(id); else next.delete(id);
    return next;
  });

  // ---- one row
  const restore = async (item: ArchiveItem) => {
    if (!tab) return;
    const name = tab === 'accounts' ? maskAccountText(titleOf(item)) : titleOf(item);
    setRowBusy(item.id, true);
    try {
      if (tab === 'deleted') {
        const { ok } = await restoreDeletedNotes([item.id]);
        await removed([item.id]);
        if (ok) showToast(`Note “${name}” restored.`, 'success');
        else showToast(`“${name}” is no longer in Recently deleted.`, 'error');
        setRowBusy(item.id, false);
        return;
      }
      let undo: () => Promise<unknown>;
      if (tab === 'notes') { await unarchiveNote(item.id); undo = () => archiveNote(item.id); }
      else if (tab === 'activities') { await unarchiveActionItem(item.id); undo = () => archiveActionItem(item.id); }
      else { const kind = ENTITY[tab]!; await restoreEntity(kind, item.id); undo = () => archiveEntity(kind, item.id); }
      await removed([item.id]);
      showUndoToast({
        message: `${ENTITY_LABEL[tab]} “${name}” restored.`,
        onUndo: async () => {
          try { await undo(); afterUndo(); } catch { showToast(`Could not archive “${name}” again.`, 'error'); }
        },
      });
    } catch {
      showToast('Could not restore. Try again.', 'error');
    }
    setRowBusy(item.id, false);
  };

  const doDelete = async () => {
    const item = confirmDelete;
    if (!item || !tab) return;
    setConfirmDelete(null);
    setRowBusy(item.id, true);
    try {
      if (tab === 'notes' || tab === 'deleted') await deleteNote(item.id, 'gone');
      else if (tab === 'activities') await deleteActionItem(item.id);
      else if (tab === 'people') await deletePerson(item.id);
      else if (tab === 'contacts') await deleteCustomer(item.id);
      else if (tab === 'clusters') await deleteCluster(item.id);
      showToast(`${ENTITY_LABEL[tab]} deleted permanently.`, 'success');
      await removed([item.id]);
    } catch {
      showToast('Could not delete. Try again.', 'error');
    }
    setRowBusy(item.id, false);
  };

  // ---- many rows (notes, activities and deleted notes)
  const bulkKind = bulkKindOf(tab);
  const bulkRestore = async () => {
    if (!bulkKind) return;
    const ids = [...selected];
    setBulkBusy(true);
    const ok: number[] = [];
    let failed = 0;
    try {
      for (const part of chunkIds(ids)) {
        const answer = bulkKind === 'deleted' ? await restoreDeletedNotes(part)
          : bulkKind === 'notes' ? await bulkNotes(part, 'unarchive') : await bulkActionItems(part, 'unarchive');
        answer.results.forEach((r) => { if (r.status === 'ok') ok.push(r.id); else failed += 1; });
      }
    } catch {
      showToast('Could not restore everything. Try again.', 'error');
    }
    setBulkBusy(false);
    await removed(ok);
    if (failed) showToast(`${failed} could not be restored; they stay selected.`, 'error');
    if (ok.length && bulkKind === 'deleted') showToast(`${rowCountLabel(bulkKind, ok.length)} restored.`, 'success');
    else if (ok.length) {
      showUndoToast({
        message: `${rowCountLabel(bulkKind, ok.length)} restored.`,
        onUndo: async () => {
          try {
            for (const part of chunkIds(ok)) {
              if (bulkKind === 'notes') await bulkNotes(part, 'archive'); else await bulkActionItems(part, 'archive');
            }
            afterUndo();
          } catch { showToast('Could not archive them again.', 'error'); }
        },
      });
    }
  };

  const bulkDelete = async () => {
    const ids = confirmBulkDelete;
    if (!bulkKind || !ids) return;
    setConfirmBulkDelete(null);
    setBulkBusy(true);
    const ok: number[] = [];
    const reasons: string[] = [];
    try {
      for (const part of chunkIds(ids)) {
        const answer = await deleteArchived(bulkKind, part);
        answer.results.forEach((r) => { if (r.status === 'ok') ok.push(r.id); else if (r.reason) reasons.push(r.reason); });
      }
    } catch {
      showToast('Could not delete everything. Try again.', 'error');
    }
    setBulkBusy(false);
    await removed(ok);
    if (ok.length) showToast(`${rowCountLabel(bulkKind, ok.length)} deleted permanently.`, 'success');
    if (reasons.length) showToast(`${reasons.length} not deleted: ${[...new Set(reasons)].join('; ')}`, 'error', 8000);
  };

  /** Every deleted note that matches the filters, not only the rows loaded so far. */
  const askDeleteAll = async () => {
    setBulkBusy(true);
    try {
      const ids: number[] = [];
      for (;;) {
        const page = await getArchivePage(buildArchiveQuery('deleted', f, ids.length, BULK_MAX));
        ids.push(...page.items.map((r) => r.id));
        if (!page.has_more || page.items.length === 0) break;
      }
      setConfirmBulkDelete(ids);
    } catch {
      showToast('Could not read Recently deleted. Try again.', 'error');
    }
    setBulkBusy(false);
  };

  // ---- filters
  const setFilter = <K extends keyof ArchiveFilterState>(key: K, value: ArchiveFilterState[K]) => setFilters((cur) => ({ ...cur, [key]: value }));
  const switchTab = (kind: ArchiveListKind) => {
    if (kind === tab) return;
    setFilters((cur) => ({
      ...cur,
      accountId: bulkKindOf(kind) ? cur.accountId : null,
      source: kind === 'activities' ? cur.source : '',
      sensitive: kind === 'notes' || kind === 'deleted' ? cur.sensitive : '',
    }));
    setCollapsed(new Set());
    setItems([]);
    setFacets(null);
    setTab(kind);
  };
  const clearFilters = () => { setSearch(''); setFilters((cur) => ({ ...EMPTY_FILTERS, sort: cur.sort })); };

  const monthCounts = useMemo(() => Object.fromEntries((facets?.months ?? []).map((m) => [m.month, m.count])), [facets]);
  const years = useMemo(() => yearsOf(facets?.months ?? []), [facets]);
  const toggleMonth = (month: string) => setCollapsed((cur) => {
    const next = new Set(cur);
    if (next.has(month)) next.delete(month); else next.add(month);
    return next;
  });
  const toggleRow = (id: number) => setSelected((cur) => {
    const next = new Set(cur);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleRows = (ids: number[], on: boolean) => setSelected((cur) => {
    const next = new Set(cur);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    return next;
  });
  const allInView = items.length > 0 && items.every((r) => selected.has(r.id));

  const tabs = ARCHIVE_TABS.filter((t) => t.kind !== 'deleted' || binEnabled || tab === 'deleted' || (counts?.deleted ?? 0) > 0);
  const filtered = hasFilters({ ...filters, q: search });
  const grandTotal = counts?.total ?? 0;
  const kindLabel = tab === 'deleted' ? (total === 1 ? 'deleted note' : 'deleted notes') : ARCHIVE_TABS.find((t) => t.kind === tab)?.label.toLowerCase() ?? '';
  const accountsFacet = facets?.accounts ?? [];
  const selectedAccountMissing = filters.accountId !== null && !accountsFacet.some((a) => a.id === filters.accountId);
  const periodKnown = years.some((y) => y.year === filters.period || y.months.some((m) => m.month === filters.period));

  return (
    <div className={`space-y-5 arc-page${selected.size > 0 ? ' has-bulk' : ''}`}>
      <SectionHeader
        title={`Archive${counts ? ` (${fmt(grandTotal)})` : ''}`}
        description="Archived accounts, notes, activities, people, customer contacts and groups. They are hidden everywhere else but nothing is lost: restore brings them back exactly as they were."
      />

      {counts && grandTotal === 0 && !counts.deleted && tab !== 'deleted' && !includePrivate ? (
        <div className="arc-list arc-box"><div className="arc-empty">
          <Archive className="w-6 h-6 mx-auto mb-2" />
          Nothing is archived. Use Archive instead of Delete on a note, activity, account, person, customer or group and it will show up here.
          <div className="arc-empty-x"><IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} /></div>
        </div></div>
      ) : (
        <>
          <div className="arc-tabs" role="tablist" aria-label="What is archived">
            {tabs.map((t) => (
              <button key={t.kind} id={SEARCH_ID[t.kind]} type="button" role="tab" aria-selected={tab === t.kind} className={tab === t.kind ? 'on' : ''}
                onClick={() => switchTab(t.kind)} data-testid={`archive-tab-${t.kind}`}>
                {t.label}<span className="arc-tab-n">{counts ? fmt(counts[t.kind]) : '…'}</span>
              </button>
            ))}
          </div>

          <div className="arc-bar" role="search">
            <label className="arc-search">
              <Search className="w-4 h-4" aria-hidden="true" />
              <input type="search" value={search} onChange={(e) => setSearch(e.target.value)}
                placeholder={bulkKind ? 'Search titles and accounts…' : 'Search names…'} aria-label="Search the archive" />
            </label>
            {bulkKind && (
              <select className="arc-sel" aria-label="Account" value={filters.accountId ?? ''}
                onChange={(e) => setFilter('accountId', e.target.value ? Number(e.target.value) : null)}>
                <option value="">All accounts</option>
                {selectedAccountMissing && <option value={filters.accountId!}>Selected account (0)</option>}
                {accountsFacet.map((a) => <option key={a.id} value={a.id}>{maskAccountText(a.name)}{a.is_personal ? ' (private)' : ''} ({fmt(a.count)})</option>)}
              </select>
            )}
            <select className="arc-sel" aria-label={tab === 'notes' ? 'Last changed in' : tab === 'deleted' ? 'Deleted in' : 'Archived in'} value={filters.period}
              onChange={(e) => setFilter('period', e.target.value)}>
              <option value="">Any time</option>
              {filters.period && !periodKnown && (
                <option value={filters.period}>{/^\d{4}$/.test(filters.period) ? filters.period : monthLabel(filters.period)}</option>
              )}
              {years.map((y) => (
                <optgroup key={y.year} label={y.year}>
                  <option value={y.year}>All of {y.year} ({fmt(y.count)})</option>
                  {y.months.map((m) => <option key={m.month} value={m.month}>{monthLabel(m.month)} ({fmt(m.count)})</option>)}
                </optgroup>
              ))}
            </select>
            {tab === 'activities' && (
              <div className="arc-seg" role="group" aria-label="Archived by">
                {([['', 'All'], ['manual', 'By you'], ['auto', 'Automatically']] as const).map(([value, label]) => (
                  <button key={value || 'all'} type="button" aria-pressed={filters.source === value} className={filters.source === value ? 'on' : ''}
                    onClick={() => setFilter('source', value)}>
                    {label}{value && facets?.sources ? <span className="arc-tab-n">{fmt(facets.sources[value])}</span> : null}
                  </button>
                ))}
              </div>
            )}
            {(tab === 'notes' || tab === 'deleted') && (
              <select className="arc-sel" aria-label="Sensitive notes" value={filters.sensitive} onChange={(e) => setFilter('sensitive', e.target.value as ArchiveFilterState['sensitive'])}>
                <option value="">All notes</option>
                <option value="hide">Without sensitive</option>
                <option value="only">Only sensitive</option>
              </select>
            )}
            <select className="arc-sel" aria-label="Sort" value={filters.sort} onChange={(e) => setFilter('sort', e.target.value as ArchiveFilterState['sort'])}>
              <option value="recent">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="name">A–Z</option>
            </select>
          </div>

          <div className="arc-meta">
            <p className="arc-summary" aria-live="polite">
              {tab && !loading && !error && items.length > 0 && (
                <>
                  {items.length < total ? `${fmt(items.length)} of ${fmt(total)}` : fmt(total)} {kindLabel}{filtered ? ' match the filters' : ''}
                  {tab === 'notes' && filters.sort !== 'name' ? ' · grouped by last change (Bublex does not record when a note was archived)' : ''}
                  {tab === 'deleted' ? ' · they stay here, and count for the free note limit, until you delete them for good' : ''}
                </>
              )}
              {filtered && (
                <button type="button" className="arc-clear" onClick={clearFilters}><X className="w-3.5 h-3.5" aria-hidden="true" /> Clear filters</button>
              )}
            </p>
            {tab === 'deleted' && items.length > 0 && (
              <button type="button" className="alc-btn bulk-del ml-auto text-sm" disabled={bulkBusy} onClick={() => void askDeleteAll()} data-testid="bin-delete-all">
                <Trash2 className="w-4 h-4" aria-hidden="true" /> {filtered ? `Delete these ${fmt(total)}…` : 'Delete all…'}
              </button>
            )}
            <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} />
          </div>

          {error && <div className="alc-msg alc-msg-err" role="alert">{error}</div>}
          {loading && items.length === 0 && !error && <div className="arc-empty"><AiBubbles variant="field" label="Loading the archive…" /></div>}

          {tab && !loading && !error && items.length === 0 && (
            <div className="arc-list arc-box"><div className="arc-empty">
              {filtered ? <>Nothing here matches these filters. <button type="button" className="arc-clear" onClick={clearFilters}>Clear filters</button></> : EMPTY_TEXT[tab]}
            </div></div>
          )}

          {tab && items.length > 0 && (
            <div className={loading ? 'arc-stale' : undefined} aria-busy={loading}>
              <ArchiveList
                kind={tab}
                items={items}
                grouped={filters.sort !== 'name'}
                monthCounts={monthCounts}
                collapsed={collapsed}
                onToggleMonth={toggleMonth}
                selectable={bulkKind !== null}
                selected={selected}
                onToggleRow={toggleRow}
                onToggleRows={toggleRows}
                busy={busy}
                onRestore={(item) => void restore(item)}
                onDelete={(item) => setConfirmDelete(item)}
                onLifecycle={(item: ArchiveAccountItem) => setLifecycle({ id: item.id, name: item.name })}
              />
              {items.length < total && (
                <div className="arc-more">
                  <button type="button" className="alc-btn" disabled={loadingMore} onClick={() => void loadMore()} data-testid="archive-more">
                    {loadingMore ? <AiBubbles label="Loading more" /> : `Show ${fmt(Math.min(PAGE_SIZE, total - items.length))} more`}
                  </button>
                  <span>{fmt(items.length)} of {fmt(total)} shown</span>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {bulkKind && selected.size > 0 && (
        <BulkActionBar
          kind={bulkKind === 'activities' ? 'activities' : 'notes'}
          fixed
          count={selected.size}
          allInView={allInView}
          busy={bulkBusy}
          onToggleAll={() => toggleRows(items.map((r) => r.id), !allInView)}
          onClear={() => setSelected(new Set())}
          onUnarchive={() => void bulkRestore()}
          onDelete={() => setConfirmBulkDelete([...selected])}
        />
      )}

      {confirmBulkDelete && bulkKind && (
        <ModalDialog
          title={`Delete ${rowCountLabel(bulkKind, confirmBulkDelete.length)} permanently?`}
          message={bulkKind === 'deleted' ? 'These notes, their versions, files and links are deleted for good. This cannot be undone.'
            : bulkKind === 'notes' ? 'The selected notes, their versions, files and links are deleted for good. This cannot be undone. Restore is only possible while they are archived.'
            : 'The selected activities and their links to notes, people and opportunities are deleted for good. This cannot be undone. Restore is only possible while they are archived.'}
          confirmLabel="Delete permanently"
          cancelLabel="Cancel"
          onConfirm={() => void bulkDelete()}
          onCancel={() => setConfirmBulkDelete(null)}
        />
      )}
      {confirmDelete && tab && (
        <ModalDialog
          title={`Delete ${ENTITY_LABEL[tab].toLowerCase()} “${titleOf(confirmDelete)}” permanently?`}
          message={
            tab === 'deleted' ? 'The note, its versions, files and links are deleted for good. This cannot be undone.'
              : tab === 'notes' ? 'The note, its versions and its files are deleted for good. This cannot be undone. Restore is only possible while it is archived.'
              : tab === 'activities' ? 'The activity and its links to notes, people and opportunities are deleted for good. This cannot be undone. Restore is only possible while it is archived.'
                : tab === 'clusters' ? 'The group is deleted for good; its accounts stay but lose the group. This cannot be undone. Restore is only possible while it is archived.'
                  : `${titleOf(confirmDelete)} will be deleted for good and removed from every note and activity. This cannot be undone. Restore is only possible while it is archived.`
          }
          confirmLabel="Delete permanently"
          cancelLabel="Cancel"
          onConfirm={() => void doDelete()}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
      {lifecycle && (
        <AccountLifecycleDialog
          accountId={lifecycle.id}
          accountName={lifecycle.name}
          onClose={() => setLifecycle(null)}
          onChanged={() => { reload(); onChanged?.(); }}
        />
      )}
    </div>
  );
}

export default ArchiveSection;
