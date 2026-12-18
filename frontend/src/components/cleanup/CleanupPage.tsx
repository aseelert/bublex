/**
 * Clean-up page (/cleanup)
 * ========================
 *
 * "Tidy up": what in the data is incomplete or stale, from POST /api/cleanup (read-only; POST only because the
 * ignored keys go in the body). One group at a time: a rail on the left lists the groups in severity order with
 * their counts; the open group (`?group=` in the URL) has a search, an account filter, "Group by account" and
 * "Ignored", and pages of PAGE_SIZE rows with "Show more" (the server pages with `offset`, so counts stay exact).
 *
 * Every row keeps its one-click fix (CleanupFixes.tsx). Rows can be selected (checkbox, Shift for a range,
 * "Select all N" loads the rest): the bulk bar then offers Done / +1 week / Archive for overdue activities
 * (POST /action-items/bulk), Add person for notes without people (POST /notes/bulk) and Ignore for every group.
 * Bulk changes of more than CONFIRM_OVER rows ask first; every bulk change offers Undo.
 * "Ignore" stays a setting of this browser (`bxCleanupIgnored`). Account names are masked like everywhere else.
 * Sensitive notes only ever show their title. Styles: cleanup.css.
 */
import AiBubbles from '../common/AiBubbles';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Check, Eye, EyeOff, Layers, RefreshCw, Search, Sparkles, Undo2, X } from 'lucide-react';
import IncludePrivateChip from '../common/IncludePrivateChip';
import ModalDialog from '../common/ModalDialog';
import { showUndoToast } from '../common/UndoToast';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import TopNav from '../common/TopNav';
import { showToast } from '../common/Toast';
import { bulkActionItems, bulkNotes, getPersons, type BulkAnswer } from '../../services/api';
import {
  queryCleanup, type CleanupAccountFacet, type CleanupGroupId, type CleanupItem, type CleanupResponse,
} from '../../services/api/cleanup.api';
import type { Person } from '../../types';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../utils/account/accountMask';
import {
  addDaysIso, bulkActions, bulkIds, chunks, CONFIRM_OVER, IGNORED_STORAGE_KEY, itemKey, mergePage, PAGE_SIZE, parseIgnored,
  pickGroup, rowsLabel, runsByAccount, serialiseIgnored, showingLabel, subtitle, undoPlan, type BulkAction,
} from '../../utils/cleanup/cleanup';
import { CleanupBulkBar, FixControl } from './CleanupFixes';
import { appStorage } from '../../utils/storage';

const LEAVE_MS = 260;
/** Rows that slide out one by one; a bigger bulk change just disappears. */
const ANIMATE_UP_TO = 30;

function loadIgnored(): Set<string> {
  try {
    return parseIgnored(appStorage.getItem(IGNORED_STORAGE_KEY));
  } catch {
    return new Set();
  }
}

const reason = (err: unknown): string => {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : err instanceof Error ? err.message : 'Could not save';
};

const germanDate = (iso: string) => iso.split('-').reverse().join('.');

interface ListState {
  group: CleanupGroupId;
  rows: CleanupItem[];
  count: number;
  truncated: boolean;
  accounts: CleanupAccountFacet[];
}

interface Confirm {
  title: string;
  message: string;
  label: string;
  run: () => void;
}

function Row({
  item, rowKey, selected, ignoredView, leaving, masked, onSelect, onFixed, onIgnore, onRestore,
}: {
  item: CleanupItem;
  rowKey: string;
  selected: boolean;
  ignoredView: boolean;
  leaving: boolean;
  masked: boolean;
  onSelect: (shift: boolean) => void;
  onFixed: () => void;
  onIgnore: () => void;
  onRestore: () => void;
}) {
  const fail = useCallback((message: string) => showToast(message, 'error'), []);
  return (
    <li className={`cu-row${leaving ? ' is-leaving' : ''}${ignoredView ? ' is-ignored' : ''}${selected ? ' is-picked' : ''}`} data-testid="cleanup-row" data-key={rowKey}>
      <input
        type="checkbox"
        className="cu-check"
        checked={selected}
        onChange={() => undefined}
        onClick={(e) => onSelect(e.shiftKey)}
        aria-label={`Select ${item.title}`}
      />
      <div className="cu-row-main">
        <span className="cu-title">{item.title}</span>
        <span className="cu-sub">
          {item.account_name && (
            <span className={ACCOUNT_NAME_CLASS}>{masked ? maskAccountText(item.account_name) : item.account_name}</span>
          )}
          {item.account_name && item.detail ? ' · ' : ''}
          {item.detail}
        </span>
      </div>
      <div className="cu-row-fix">
        {ignoredView ? (
          <button type="button" className="cu-btn" onClick={onRestore}><Undo2 className="w-3.5 h-3.5" /> Stop ignoring</button>
        ) : (
          <>
            <FixControl item={item} onFixed={onFixed} onFail={fail} />
            <button type="button" className="cu-icon" onClick={onIgnore} title="Ignore this finding" aria-label={`Ignore ${item.title}`}>
              <EyeOff className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </li>
  );
}

export default function CleanupPage() {
  const masked = useAccountMask();
  const [params, setParams] = useSearchParams();
  const wanted = params.get('group');
  const [overview, setOverview] = useState<CleanupResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ignored, setIgnored] = useState<Set<string>>(loadIgnored);
  const ignoredRef = useRef(ignored);
  ignoredRef.current = ignored;
  const [includePrivate, setIncludePrivate] = useIncludePrivate('cleanup');

  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [accountId, setAccountId] = useState<number | null>(null);
  const [byAccount, setByAccount] = useState(false);
  const [ignoredView, setIgnoredView] = useState(false);
  const [list, setList] = useState<ListState | null>(null);
  const [listLoading, setListLoading] = useState(false);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const anchor = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [persons, setPersons] = useState<Person[] | null>(null);
  const listToken = useRef(0);

  const active = useMemo(() => (overview ? pickGroup(overview.groups, wanted) : null), [overview, wanted]);
  const activeGroup = overview?.groups.find((g) => g.id === active) ?? null;

  // search waits until typing pauses
  useEffect(() => {
    const t = window.setTimeout(() => setQ(search.trim()), 250);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadOverview = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const data = await queryCleanup({ limit: 1, ignored: [...ignoredRef.current], ...(includePrivate ? { include_private: true } : {}) });
      setOverview(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the clean-up list');
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [includePrivate]);
  useEffect(() => { void loadOverview(); }, [loadOverview]);

  const listQuery = useCallback((group: CleanupGroupId, offset: number, limit = PAGE_SIZE) => queryCleanup({
    group,
    limit,
    offset,
    ...(q ? { q } : {}),
    ...(accountId != null ? { account_id: accountId } : {}),
    ...(byAccount ? { sort: 'account' as const } : {}),
    ...(includePrivate ? { include_private: true } : {}),
    ignored: [...ignoredRef.current],
    ignored_only: ignoredView,
  }), [q, accountId, byAccount, includePrivate, ignoredView]);

  /** First page of the open group (after a change of group, filter or sort). */
  const loadList = useCallback(async () => {
    if (!active) { setList(null); return; }
    const token = ++listToken.current;
    setListLoading(true);
    try {
      const data = await listQuery(active, 0);
      if (token !== listToken.current) return;
      const g = data.groups[0];
      setList({ group: active, rows: g.items, count: g.count, truncated: g.truncated, accounts: g.accounts ?? [] });
      setLeaving(new Set());
      setSelected(new Set());
    } catch (err) {
      if (token === listToken.current) showToast(reason(err), 'error');
    } finally {
      if (token === listToken.current) setListLoading(false);
    }
  }, [active, listQuery]);
  useEffect(() => { void loadList(); }, [loadList]);

  /** Next page; `offset` is the rows still shown (fixed and ignored rows are gone on the server too). */
  const loadMore = useCallback(async (limit = PAGE_SIZE, base: ListState | null = list) => {
    if (!base) return null;
    const token = listToken.current;
    setListLoading(true);
    try {
      const data = await listQuery(base.group, base.rows.length, limit);
      if (token !== listToken.current) return null;
      const g = data.groups[0];
      const next: ListState = { ...base, rows: mergePage(base.rows, g.items, base.group), count: g.count, truncated: g.truncated, accounts: g.accounts ?? base.accounts };
      setList(next);
      return next;
    } catch (err) {
      showToast(reason(err), 'error');
      return null;
    } finally {
      setListLoading(false);
    }
  }, [list, listQuery]);

  const keyOf = useCallback((item: CleanupItem) => item.key ?? itemKey(list?.group ?? '', item), [list?.group]);

  const persistIgnored = (next: Set<string>) => {
    setIgnored(next);
    ignoredRef.current = next;
    try {
      appStorage.setItem(IGNORED_STORAGE_KEY, serialiseIgnored(next));
    } catch { /* private mode: the choice lasts until reload */ }
  };

  /** Take rows out of the list at once (they are fixed or ignored), then refresh the counts. */
  const dropRows = (keys: string[]) => {
    if (!keys.length) return;
    const gone = new Set(keys);
    const finish = () => {
      setList((cur) => {
        if (!cur) return cur;
        const rows = cur.rows.filter((r) => !gone.has(keyOf(r)));
        return { ...cur, rows, count: Math.max(0, cur.count - (cur.rows.length - rows.length)) };
      });
      setLeaving((prev) => { const next = new Set(prev); keys.forEach((k) => next.delete(k)); return next; });
      setSelected((prev) => { const next = new Set(prev); keys.forEach((k) => next.delete(k)); return next; });
      void loadOverview(true);
    };
    if (keys.length <= ANIMATE_UP_TO) {
      setLeaving((prev) => new Set([...prev, ...keys]));
      window.setTimeout(finish, LEAVE_MS);
    } else {
      finish();
    }
  };

  // Refill: when most of the shown rows were tidied and more are waiting, fetch the next page (once per state,
  // so a failing request does not repeat itself).
  const refilled = useRef<ListState | null>(null);
  useEffect(() => {
    if (!list || !list.truncated || listLoading || list.rows.length >= PAGE_SIZE / 2 || refilled.current === list) return;
    refilled.current = list;
    void loadMore();
  }, [list, listLoading, loadMore]);

  const reloadAll = () => { void loadOverview(true); void loadList(); };

  const chooseGroup = (id: CleanupGroupId) => {
    if (id === active) return;
    setParams((prev) => { const next = new URLSearchParams(prev); next.set('group', id); return next; }, { replace: true });
    setSearch('');
    setQ('');
    setAccountId(null);
    setIgnoredView(false);
    setSelected(new Set());
    setList(null);
  };

  const rows = list?.rows ?? [];
  const shownKeys = rows.map(keyOf);
  const allShown = shownKeys.length > 0 && shownKeys.every((k) => selected.has(k));

  const toggleRow = (key: string, shift: boolean) => {
    const from = anchor.current; // read now: the updater below runs later, after the anchor moved
    setSelected((prev) => {
      const next = new Set(prev);
      if (shift && from && shownKeys.includes(from)) {
        const [a, b] = [shownKeys.indexOf(from), shownKeys.indexOf(key)].sort((x, y) => x - y);
        shownKeys.slice(a, b + 1).forEach((k) => next.add(k));
      } else if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
    anchor.current = key;
  };

  const selectEverything = async () => {
    let cur = list;
    while (cur && cur.truncated) {
      cur = await loadMore(200, cur);
    }
    if (cur) setSelected(new Set(cur.rows.map(keyOf)));
  };

  // ---------------------------------------------------------------- one row

  const ignoreOne = (item: CleanupItem) => {
    const key = keyOf(item);
    persistIgnored(new Set(ignoredRef.current).add(key));
    dropRows([key]);
    showUndoToast({
      message: 'Finding ignored',
      onUndo: () => { const next = new Set(ignoredRef.current); next.delete(key); persistIgnored(next); reloadAll(); },
    });
  };
  const restoreOne = (item: CleanupItem) => {
    const key = keyOf(item);
    const next = new Set(ignoredRef.current);
    next.delete(key);
    persistIgnored(next);
    dropRows([key]);
  };

  // ---------------------------------------------------------------- bulk

  /** Runs one bulk action in chunks of 200 and returns the ids that were changed. */
  const inChunks = async (ids: number[], call: (chunk: number[]) => Promise<BulkAnswer>): Promise<{ ok: Set<number>; failed: number }> => {
    const ok = new Set<number>();
    let failed = 0;
    for (const chunk of chunks(ids)) {
      const answer = await call(chunk);
      answer.results.forEach((r) => (r.status === 'ok' ? ok.add(r.id) : failed++));
    }
    return { ok, failed };
  };

  const doBulk = async (action: BulkAction, items: CleanupItem[], personId?: number) => {
    const keys = items.map(keyOf);
    if (action === 'ignore' || action === 'restore') {
      const next = new Set(ignoredRef.current);
      keys.forEach((k) => (action === 'ignore' ? next.add(k) : next.delete(k)));
      persistIgnored(next);
      dropRows(keys);
      showUndoToast({
        message: `${rowsLabel(keys.length)} ${action === 'ignore' ? 'ignored' : 'shown again'}`,
        onUndo: () => {
          const back = new Set(ignoredRef.current);
          keys.forEach((k) => (action === 'ignore' ? back.delete(k) : back.add(k)));
          persistIgnored(back);
          reloadAll();
        },
      });
      return;
    }
    const ids = bulkIds(items);
    setBusy(true);
    try {
      let result: { ok: Set<number>; failed: number };
      let verb: string;
      let undo: () => Promise<unknown>;
      if (action === 'assign' && personId) {
        result = await inChunks(ids, (c) => bulkNotes(c, 'assign_person', { person_id: personId }));
        const done = [...result.ok];
        verb = `Added ${persons?.find((p) => p.id === personId)?.name ?? 'the colleague'} to ${rowsLabel(done.length, 'note')}`;
        undo = () => inChunks(done, (c) => bulkNotes(c, 'unassign_person', { person_id: personId }));
      } else if (action === 'done') {
        result = await inChunks(ids, (c) => bulkActionItems(c, 'set_status', { status: 'completed' }));
        const okItems = items.filter((i) => result.ok.has(i.id as number));
        verb = `${rowsLabel(okItems.length, 'activity', 'activities')} marked done`;
        undo = () => Promise.all(undoPlan(okItems, 'status').map((p) => inChunks(p.ids, (c) => bulkActionItems(c, 'set_status', { status: p.value }))));
      } else if (action === 'week') {
        result = await inChunks(ids, (c) => bulkActionItems(c, 'set_due_date', { due_date: addDaysIso(new Date(), 7) }));
        const okItems = items.filter((i) => result.ok.has(i.id as number));
        verb = `${rowsLabel(okItems.length, 'activity', 'activities')} moved by one week`;
        undo = () => Promise.all(undoPlan(okItems, 'due_date').map((p) => inChunks(p.ids, (c) => bulkActionItems(c, 'set_due_date', { due_date: p.value }))));
      } else if (action === 'archive') {
        result = await inChunks(ids, (c) => bulkActionItems(c, 'archive'));
        const done = [...result.ok];
        verb = `${rowsLabel(done.length, 'activity', 'activities')} archived`;
        undo = () => inChunks(done, (c) => bulkActionItems(c, 'unarchive'));
      } else {
        return;
      }
      dropRows(items.filter((i) => result.ok.has(i.id as number)).map(keyOf));
      if (result.ok.size) showUndoToast({ message: verb, onUndo: async () => { await undo(); reloadAll(); } });
      if (result.failed) showToast(`${rowsLabel(result.failed)} could not be changed and stay selected`, 'error');
    } catch (err) {
      showToast(reason(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  const onBulk = (action: BulkAction, personId?: number) => {
    if (action === 'assign' && !personId) return;
    const items = rows.filter((r) => selected.has(keyOf(r)));
    if (!items.length) return;
    const writes = action !== 'ignore' && action !== 'restore';
    if (writes && items.length > CONFIRM_OVER) {
      const n = rowsLabel(items.length, 'activity', 'activities');
      const what: Partial<Record<BulkAction, string>> = {
        done: `Mark ${n} as done?`,
        week: `Move the due date of ${n} to ${germanDate(addDaysIso(new Date(), 7))}?`,
        archive: `Archive ${n}?`,
        assign: `Add ${persons?.find((p) => p.id === personId)?.name ?? 'this colleague'} to ${rowsLabel(items.length, 'note')}?`,
      };
      setConfirm({
        title: what[action] ?? 'Change the selected rows?',
        message: 'This changes every selected row at once. You can undo it from the message that appears afterwards.',
        label: 'Change all',
        run: () => void doBulk(action, items, personId),
      });
      return;
    }
    void doBulk(action, items, personId);
  };

  const needPersons = () => {
    if (persons) return;
    getPersons()
      .then((found) => setPersons([...found].sort((a, b) => a.name.localeCompare(b.name))))
      .catch((err) => showToast(reason(err), 'error'));
  };

  // ---------------------------------------------------------------- render

  const groups = overview?.groups ?? [];
  const filtering = Boolean(q) || accountId != null;
  const facetName = (f: { id: number | null; name: string | null }) => (f.name ? (masked ? maskAccountText(f.name) : f.name) : 'No account');
  const facetCount = (id: number | null) => list?.accounts.find((a) => a.id === id)?.count;

  const renderRow = (item: CleanupItem) => {
    const key = keyOf(item);
    return (
      <Row
        key={key}
        item={item}
        rowKey={key}
        masked={masked}
        selected={selected.has(key)}
        ignoredView={ignoredView}
        leaving={leaving.has(key)}
        onSelect={(shift) => toggleRow(key, shift)}
        onFixed={() => dropRows([key])}
        onIgnore={() => ignoreOne(item)}
        onRestore={() => restoreOne(item)}
      />
    );
  };

  const onRailKey = (e: KeyboardEvent) => {
    if (!active || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    const i = groups.findIndex((g) => g.id === active);
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : -1;
    const next = groups[(i + step + groups.length) % groups.length];
    if (next) {
      chooseGroup(next.id);
      window.requestAnimationFrame(() => document.getElementById(`cu-tab-${next.id}`)?.focus());
    }
  };

  return (
    <div className="min-h-screen bg-apple-gray-50 cu-page">
      <TopNav />
      <div className="max-w-6xl mx-auto px-6 py-6 space-y-5 cu-wrap">
        <div className="cu-head">
          <span className="cu-head-ic"><Sparkles className="w-5 h-5" /></span>
          <div className="cu-head-tx">
            <h1 className="text-2xl font-semibold text-apple-gray-900">Clean-up</h1>
            <p className="text-sm text-apple-gray-500" data-testid="cleanup-subtitle">{overview ? subtitle(overview.totals) : 'Looking for things to tidy...'}</p>
          </div>
          <div className="cu-head-act">
            <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} />
            <button type="button" className="cu-tool" onClick={reloadAll} title="Look again">
              <RefreshCw className={`w-4 h-4${loading || listLoading ? ' animate-spin' : ''}`} /> Refresh
            </button>
          </div>
        </div>

        {error && <div className="cu-card p-3 text-sm text-error" role="alert">{error}</div>}
        {!overview && !error && <div className="cu-card p-3"><AiBubbles variant="field" label="Looking for things to tidy" /></div>}

        {overview && groups.length === 0 && !error && (
          <div className="cu-card cu-empty">
            <span className="cu-head-ic"><Check className="w-5 h-5" /></span>
            <p className="font-semibold text-apple-gray-900">All tidy</p>
            <p className="text-sm text-apple-gray-500">No notes without people, no incomplete contacts, nothing overdue.</p>
          </div>
        )}

        {overview && groups.length > 0 && activeGroup && (
          <div className="cu-layout">
            <nav className="cu-rail" role="tablist" aria-orientation="vertical" aria-label="Clean-up groups" onKeyDown={onRailKey} data-testid="cleanup-rail">
              {groups.map((g) => (
                <button
                  key={g.id}
                  id={`cu-tab-${g.id}`}
                  type="button"
                  role="tab"
                  aria-selected={g.id === active}
                  aria-controls="cu-panel"
                  tabIndex={g.id === active ? 0 : -1}
                  className={`cu-tab sev-${g.severity}${g.id === active ? ' is-on' : ''}${g.total === 0 ? ' is-empty' : ''}`}
                  onClick={() => chooseGroup(g.id)}
                  data-testid={`cleanup-tab-${g.id}`}
                  title={g.hint}
                >
                  <span className="cu-dot" aria-hidden="true" />
                  <span className="cu-tab-lbl">{g.label}</span>
                  <span className="cu-count">{g.total}</span>
                </button>
              ))}
            </nav>

            <section id="cu-panel" role="tabpanel" aria-labelledby={`cu-tab-${activeGroup.id}`} className={`cu-card cu-panel sev-${activeGroup.severity}`}
              data-testid={`cleanup-group-${activeGroup.id}`}>
              <header className="cu-card-head">
                <h2>{activeGroup.label}</h2>
                <span className="cu-count">{ignoredView ? activeGroup.ignored : activeGroup.total}</span>
                <span className="cu-hint">{ignoredView ? 'Ignored in this browser' : activeGroup.hint}</span>
              </header>

              <div className="cu-toolbar" role="search">
                <label className="cu-search">
                  <Search className="w-4 h-4" aria-hidden="true" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={`Search ${activeGroup.label.toLowerCase()}`}
                    aria-label="Search this group"
                    data-testid="cleanup-search"
                  />
                  {search && (
                    <button type="button" className="cu-search-x" onClick={() => setSearch('')} aria-label="Clear search"><X className="w-3.5 h-3.5" /></button>
                  )}
                </label>
                {(list?.accounts.filter((a) => a.id != null).length ?? 0) > 1 || accountId != null ? (
                  <select
                    className="cu-select"
                    value={accountId ?? ''}
                    onChange={(e) => setAccountId(e.target.value ? Number(e.target.value) : null)}
                    aria-label="Account"
                    data-testid="cleanup-account"
                  >
                    <option value="">All accounts</option>
                    {(list?.accounts ?? []).filter((a) => a.id != null).map((a) => (
                      <option key={a.id} value={a.id ?? ''}>{facetName(a)} ({a.count})</option>
                    ))}
                  </select>
                ) : null}
                <button type="button" className={`cu-tool${byAccount ? ' is-on' : ''}`} aria-pressed={byAccount} onClick={() => setByAccount((v) => !v)}
                  title="Sort by account and show a heading per account" data-testid="cleanup-by-account">
                  <Layers className="w-4 h-4" /> Group by account
                </button>
                <button type="button" className={`cu-tool${ignoredView ? ' is-on' : ''}`} aria-pressed={ignoredView}
                  onClick={() => setIgnoredView((v) => !v)} disabled={!ignoredView && activeGroup.ignored === 0}
                  title={ignoredView ? 'Back to the findings waiting' : 'Findings you ignored in this browser'} data-testid="cleanup-ignored">
                  {ignoredView ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />} Ignored ({activeGroup.ignored})
                </button>
              </div>

              {!list && <AiBubbles variant="field" label="Loading the findings" />}

              {list && rows.length === 0 && !listLoading && (
                <div className="cu-none cu-empty-list">
                  {filtering ? (
                    <>
                      No findings match.{' '}
                      <button type="button" className="cu-btn" onClick={() => { setSearch(''); setQ(''); setAccountId(null); }}>Clear filters</button>
                    </>
                  ) : ignoredView ? 'Nothing ignored in this group.' : 'Nothing left in this group.'}
                </div>
              )}

              {list && rows.length > 0 && (
                <>
                  <div className="cu-listhead">
                    <input
                      type="checkbox"
                      className="cu-check"
                      checked={allShown}
                      ref={(el) => { if (el) el.indeterminate = !allShown && selected.size > 0; }}
                      onChange={() => setSelected(allShown ? new Set() : new Set(shownKeys))}
                      aria-label="Select every row shown"
                      data-testid="cleanup-select-shown"
                    />
                    <span>{selected.size ? `${rowsLabel(selected.size)} selected` : showingLabel(rows.length, list.count)}</span>
                  </div>
                  {byAccount ? (
                    runsByAccount(rows).map((run) => {
                      const runKeys = run.items.map(keyOf);
                      const all = runKeys.every((k) => selected.has(k));
                      return (
                        <div key={`${run.accountId ?? 'none'}-${runKeys[0]}`} className="cu-run">
                          <div className="cu-run-head">
                            <input type="checkbox" className="cu-check" checked={all}
                              onChange={() => setSelected((prev) => { const next = new Set(prev); runKeys.forEach((k) => (all ? next.delete(k) : next.add(k))); return next; })}
                              aria-label={`Select the shown rows of ${run.accountName ?? 'no account'}`} />
                            <span className={run.accountName ? ACCOUNT_NAME_CLASS : undefined}>{facetName({ id: run.accountId, name: run.accountName })}</span>
                            <span className="cu-count">{facetCount(run.accountId) ?? run.items.length}</span>
                          </div>
                          <ul className="cu-list-rows">{run.items.map(renderRow)}</ul>
                        </div>
                      );
                    })
                  ) : (
                    <ul className="cu-list-rows">{rows.map(renderRow)}</ul>
                  )}
                  <div className="cu-foot">
                    <span>{showingLabel(rows.length, list.count)}</span>
                    {list.truncated && (
                      <button type="button" className="cu-btn" onClick={() => void loadMore()} disabled={listLoading} data-testid="cleanup-more">
                        {listLoading ? <AiBubbles label="Loading more" /> : null} Show {Math.min(PAGE_SIZE, list.count - rows.length)} more
                      </button>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </div>

      {list && selected.size > 0 && active && (
        <CleanupBulkBar
          count={selected.size}
          actions={bulkActions(active, ignoredView)}
          busy={busy || listLoading}
          allShown={allShown}
          more={allShown ? Math.max(0, list.count - rows.length) : 0}
          persons={persons}
          onToggleShown={() => setSelected(allShown ? new Set() : new Set(shownKeys))}
          onSelectAll={() => void selectEverything()}
          onClear={() => setSelected(new Set())}
          onAction={onBulk}
          onNeedPersons={needPersons}
        />
      )}

      {confirm && (
        <ModalDialog
          title={confirm.title}
          message={confirm.message}
          confirmLabel={confirm.label}
          cancelLabel="Cancel"
          onCancel={() => setConfirm(null)}
          onConfirm={() => { const run = confirm.run; setConfirm(null); run(); }}
        />
      )}
    </div>
  );
}
