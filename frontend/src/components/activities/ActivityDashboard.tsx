import { activitiesSubtitle, shownLabel, type ActivityCounts } from '../../utils/counts/countLabels';
import IncludePrivateChip from '../common/IncludePrivateChip';
import AiBubbles from '../common/AiBubbles';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { useListHotkeys } from '../../hooks/useListHotkeys';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { useIsActiveTab } from '../../contexts/PageTabsContext';
import { showUndoToast } from '../common/UndoToast';
import { showToast } from '../common/Toast';
import { useAgentDataChanged } from '../../utils/agent/dataChanged';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  DragEndEvent,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  Plus,
  Eye,
  EyeOff,
  X,
  Building2,
  User,
  Search,
  LayoutList,
  LayoutGrid,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Archive,
  CalendarPlus,
  Repeat,
  Lock,
  Check,
  CheckSquare,
} from 'lucide-react';
import {
  getActionItems,
  getActionItemCounts,
  createActionItem,
  updateActionItem,
  updateActionItemPosition,
  deleteActionItem,
  archiveActionItem,
  bulkActionItems,
  unarchiveActionItem,
  getActionItem,
  getAccounts,
  getPersons,
  getUserPreferences,
  updateUserPreferences,
} from '../../services/api';
import type { ActionItem, ActionItemStatus, Account, Person } from '../../types';
import ActionItemCard from '../activities/ActionItemCard';
import BulkActionBar from '../common/BulkActionBar';
import * as sel from '../../utils/selection/selection';
import ActivityCalendarBox from './ActivityCalendarBox';
import { ActionItemEditor } from '../common/lazyModals';
import ActionItemViewer from '../activities/ActionItemViewer';
import KanbanBoard from '../activities/KanbanBoard';
import ActivityCalendar from './ActivityCalendar';
import FilterChips from './FilterChips';
import ActivityViewsMenu from './ActivityViewsMenu';
import RecurringActivities from './RecurringActivities';
import { buildChips, fromActivityViewFilters, toActivityViewFilters, type FilterChip } from '../../utils/activityViews';
import type { CalendarView } from '../../utils/activityCalendar';
import type { SavedView } from '../../services/api/saved-views.api';
import ActivityStats, { type DueFilter } from './ActivityStats';
import FilterPicker, { type FilterOption } from './FilterPicker';
import PersonPicker from '../common/PersonPicker';
import { personIdsParam } from '../../utils/personPicker';
import { ARCHIVED_GROUP_KEY, GROUP_PAGE_SIZE, groupItems, isClosed, visibleItems, isDueThisWeek, isOverdue, splitPrivate, type GroupBy } from './activityUtils';
import TopNav from '../common/TopNav';
import { getAccountBrand } from '../../utils/account';
import BxSelect from '../common/BxSelect';
import { getString, setString, appStorage } from '../../utils/storage';

const UNASSIGNED_ID = -1;

type OrderBy = 'position' | 'due_date' | 'created_at';

function ActivityDashboard() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [initialLoading, setInitialLoading] = useState(true);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [persons, setPersons] = useState<Person[]>([]);

  const [viewMode, setViewMode] = useState<'list' | 'kanban' | 'calendar'>('list');

  // Filters
  const [filterAccountIds, setFilterAccountIds] = useState<number[]>([]);
  const [filterPersonIds, setFilterPersonIds] = useState<number[]>([]);
  const [filterStatuses, setFilterStatuses] = useState<ActionItemStatus[]>([]);
  const [dueFilter, setDueFilter] = useState<DueFilter>(null);
  const [orderBy, setOrderBy] = useState<OrderBy>('position');
  const [groupBy, setGroupBy] = useState<GroupBy>('due');
  const [searchQuery, setSearchQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  // Select mode (list view): tick activities for one bulk action. Works on ids, so paged-out rows stay selected.
  const [selectMode, setSelectMode] = useState(false);
  const [selection, setSelection] = useState<sel.SelectionState>(sel.emptySelection);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [showRecurring, setShowRecurring] = useState(false);
  useEffect(() => { setSelection((cur) => sel.prune(cur, actionItems.map((i) => i.id))); }, [actionItems]);
  useEffect(() => {
    if (!selectMode) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sel.isTypingTarget(e.target)) { setSelectMode(false); setSelection(sel.emptySelection); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selectMode]);
  const [includePrivate, setIncludePrivate] = useIncludePrivate('activities');
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set(['closed', ARCHIVED_GROUP_KEY]));

  // Editor state
  const [editingItem, setEditingItem] = useState<ActionItem | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  // Read mode first: an activity opens in the viewer; Edit switches to the editor.
  const [viewingId, setViewingId] = useState<number | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);

  // Privacy mode
  const [maskAccountNames, setMaskAccountNames] = useState(false);

  // Track if filters have been loaded from localStorage
  const [filtersLoaded, setFiltersLoaded] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Load filters from localStorage on mount
  useEffect(() => {
    const savedFilters = getString('activityFilters');
    if (savedFilters) {
      try {
        const parsed = JSON.parse(savedFilters);
        if (parsed.filterAccountIds) setFilterAccountIds(parsed.filterAccountIds);
        if (parsed.filterPersonIds) setFilterPersonIds(parsed.filterPersonIds);
        if (parsed.filterStatuses) setFilterStatuses(parsed.filterStatuses);
        if (parsed.orderBy) setOrderBy(parsed.orderBy);
        if (['list', 'kanban', 'calendar'].includes(parsed.viewMode)) setViewMode(parsed.viewMode);
        if (parsed.groupBy) setGroupBy(parsed.groupBy);
        if (parsed.showArchived) setShowArchived(true);
      } catch (err) {
        console.error('Failed to parse saved filters:', err);
      }
    }
    setFiltersLoaded(true);
  }, []);

  // Save filters to localStorage when they change (but not on initial mount)
  useEffect(() => {
    if (!filtersLoaded) return;
    appStorage.setItem(
      'activityFilters',
      JSON.stringify({ filterAccountIds, filterPersonIds, filterStatuses, orderBy, viewMode, groupBy, showArchived })
    );
  }, [filterAccountIds, filterPersonIds, filterStatuses, orderBy, viewMode, groupBy, showArchived, filtersLoaded]);

  useEffect(() => {
    loadData();
    loadUserPreferences();
  }, []);

  // Return-nav context captured from URL when opening an activity from a note
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [returnNoteId, setReturnNoteId] = useState<string | null>(null);
  const [returnAccountId, setReturnAccountId] = useState<string | null>(null);

  // `?new=1&account=ID` (command palette: New activity) opens an empty editor for that account
  const [newDraftAccount, setNewDraftAccount] = useState<number | null>(null);
  useEffect(() => {
    if (searchParams.get('new') !== '1') return;
    const acc = parseInt(searchParams.get('account') || '', 10);
    setNewDraftAccount(Number.isNaN(acc) ? null : acc);
    setEditingItem(null);
    setShowEditor(true);
    setSearchParams({}, { replace: true });
  }, [searchParams]); // eslint-disable-line react-hooks/exhaustive-deps

  // ?edit=<id> (or ?activity=<id>, e.g. from Goals and Statistics) opens the activity; an archived one that the
  // list does not hold is loaded on its own
  const [deepItem, setDeepItem] = useState<ActionItem | null>(null);
  useEffect(() => {
    const editId = searchParams.get('edit') || searchParams.get('activity');
    if (editId && actionItems.length > 0) {
      const id = parseInt(editId);
      const itemToEdit = actionItems.find((item) => item.id === id);
      setReturnTo(searchParams.get('returnTo'));
      setReturnNoteId(searchParams.get('noteId'));
      setReturnAccountId(searchParams.get('accountId'));
      setSearchParams({});
      if (itemToEdit) {
        setViewingId(itemToEdit.id);
      } else if (id) {
        getActionItem(id).then((loaded) => { setDeepItem(loaded); setViewingId(loaded.id); }).catch(() => undefined);
      }
    }
  }, [searchParams, actionItems]);

  const loadUserPreferences = async () => {
    try {
      const prefs = await getUserPreferences();
      setMaskAccountNames(prefs.mask_account_names);
    } catch (error) {
      console.error('Failed to load user preferences:', error);
    }
  };

  const handleMaskToggle = async () => {
    const newValue = !maskAccountNames;
    setMaskAccountNames(newValue);
    try {
      await updateUserPreferences({ mask_account_names: newValue });
    } catch (error) {
      console.error('Failed to update user preferences:', error);
      setMaskAccountNames(!newValue);
    }
  };

  // Status filtering is client-side, so changing it doesn't refetch.
  useEffect(() => {
    if (!filtersLoaded) return;
    loadActionItems();
  }, [filterAccountIds, filterPersonIds, orderBy, showArchived, includePrivate, filtersLoaded]);

  useAgentDataChanged(({ kinds }) => {
    if (filtersLoaded && kinds.includes('activity')) void loadActionItems();
    if (kinds.includes('account') || kinds.includes('person')) void loadData();
  });

  const loadData = async () => {
    try {
      const [accountsData, personsData] = await Promise.all([getAccounts(), getPersons()]);
      setAccounts(accountsData);
      setPersons(personsData);
    } catch (error) {
      console.error('Failed to load data:', error);
    }
  };

  const loadActionItems = async () => {
    try {
      const params: any = { order_by: orderBy };
      // Archived activities are hidden by the API unless asked for.
      if (showArchived) params.include_archived = true;
      if (includePrivate) params.include_private = true;
      // The API filters by one account; several accounts are narrowed client-side below.
      if (filterAccountIds.length === 1) params.account_id = filterAccountIds[0];
      // Several owners go to the API as person_ids (any of them). "Unassigned" is not a person: with it
      // selected everything is loaded and the owner filter below does the narrowing.
      if (filterPersonIds.length > 0 && !filterPersonIds.includes(UNASSIGNED_ID)) {
        params.person_ids = personIdsParam(filterPersonIds);
      }

      let items = await getActionItems(params);

      if (filterAccountIds.length > 0) {
        items = items.filter((item) => filterAccountIds.includes(item.account_id));
      }
      if (filterPersonIds.length > 0) {
        items = items.filter((item) => {
          const owners = item.assigned_persons ?? [];
          if (owners.length === 0) return filterPersonIds.includes(UNASSIGNED_ID);
          return owners.some((p) => filterPersonIds.includes(p.id));
        });
      }
      setActionItems(items);
    } catch (error) {
      console.error('Failed to load action items:', error);
    } finally {
      setInitialLoading(false);
    }
  };

  const toggleIn = <T,>(setter: React.Dispatch<React.SetStateAction<T[]>>) => (value: T) =>
    setter((prev) => (prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]));

  const toggleAccountFilter = toggleIn(setFilterAccountIds);
  const toggleStatusFilter = toggleIn(setFilterStatuses);

  const hasActiveFilters =
    filterAccountIds.length > 0 ||
    filterPersonIds.length > 0 ||
    filterStatuses.length > 0 ||
    dueFilter !== null ||
    showArchived ||
    searchQuery.trim() !== '';

  const clearFilters = () => {
    setFilterAccountIds([]);
    setFilterPersonIds([]);
    setFilterStatuses([]);
    setDueFilter(null);
    setShowArchived(false);
    setSearchQuery('');
  };

  const personNameOf = (id: number) => persons.find((p) => p.id === id)?.name ?? `Person ${id}`;
  const chips = buildChips(
    { accountIds: filterAccountIds, personIds: filterPersonIds, statuses: filterStatuses, due: dueFilter, search: searchQuery, showArchived },
    personNameOf,
    (id) => accounts.find((a) => a.id === id)?.name ?? `Account ${id}`,
  );
  const removeChip = (chip: FilterChip) => {
    if (chip.kind === 'owner') setFilterPersonIds((p) => p.filter((id) => id !== chip.value));
    else if (chip.kind === 'account') setFilterAccountIds((p) => p.filter((id) => id !== chip.value));
    else if (chip.kind === 'status') setFilterStatuses((p) => p.filter((s) => s !== chip.value));
    else if (chip.kind === 'due') setDueFilter(null);
    else if (chip.kind === 'search') setSearchQuery('');
    else if (chip.kind === 'archived') setShowArchived(false);
  };
  const currentViewFilters = toActivityViewFilters({
    accountIds: filterAccountIds, personIds: filterPersonIds, statuses: filterStatuses, due: dueFilter,
    search: searchQuery, showArchived, orderBy, groupBy,
  });
  const applyView = (view: SavedView) => {
    const v = fromActivityViewFilters(view.filters, {
      personIds: new Set(persons.map((p) => p.id)),
      accountIds: new Set(accounts.map((a) => a.id)),
    });
    setFilterAccountIds(v.accountIds);
    setFilterPersonIds(v.personIds);
    setFilterStatuses(v.statuses);
    setDueFilter(v.due);
    setSearchQuery(v.search);
    setShowArchived(v.showArchived);
    setOrderBy(v.orderBy ?? 'position');
    setGroupBy(v.groupBy ?? 'due');
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = actionItems.findIndex((item) => item.id === active.id);
    const newIndex = actionItems.findIndex((item) => item.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;
    if (orderBy !== 'position') return;

    const newItems = arrayMove(actionItems, oldIndex, newIndex);
    setActionItems(newItems);

    try {
      for (let i = 0; i < newItems.length; i++) {
        await updateActionItemPosition(newItems[i].id, i);
      }
    } catch (error) {
      console.error('Failed to update positions:', error);
      loadActionItems();
    }
  };

  const [calendarView, setCalendarView] = useState<CalendarView>(() => (getString('activityCalendarView') === 'week' ? 'week' : 'month'));

  // Drag in the calendar: the due date changes at once, Undo puts it back.
  const handleMoveDue = async (item: ActionItem, day: string) => {
    const before = item.due_date ?? null;
    setActionItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, due_date: day } : i)));
    try {
      await updateActionItem(item.id, { due_date: day });
      showUndoToast({
        message: `Moved "${item.title}" to ${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`,
        onUndo: async () => {
          setActionItems((prev) => prev.map((i) => (i.id === item.id ? { ...i, due_date: before ?? undefined } : i)));
          await updateActionItem(item.id, { due_date: before });
          loadActionItems();
        },
      });
    } catch (error) {
      console.error('Failed to move activity:', error);
      loadActionItems();
    }
  };

  const [showFeed, setShowFeed] = useState(false);
  const icsEnabled = useFeatureFlags()('calendar_ics');
  const [newStatus, setNewStatus] = useState<ActionItemStatus | undefined>(undefined);
  const handleCreate = (status?: ActionItemStatus) => {
    setNewStatus(typeof status === 'string' ? status : undefined);
    setEditingItem(null);
    setShowEditor(true);
  };

  // Open an activity in read mode.
  const handleEdit = (item: ActionItem) => {
    setViewingId(item.id);
  };

  // List shortcuts: j / k move, Enter opens, e edits (while the list has the focus); n starts a new activity
  const listRef = useRef<HTMLDivElement>(null);
  const tabActive = useIsActiveTab();
  // The page is remembered while another one is shown: load again when it comes back, the data may have changed there
  const wasActive = useRef(tabActive);
  useEffect(() => {
    if (tabActive && !wasActive.current) { void loadActionItems(); void loadData(); }
    wasActive.current = tabActive;
  }, [tabActive]); // eslint-disable-line react-hooks/exhaustive-deps
  useListHotkeys(listRef, {
    label: 'activities',
    enabled: tabActive,
    onOpen: (id) => setViewingId(id),
    onEdit: (id) => { const it = actionItems.find((i) => i.id === id); if (it) { setEditingItem(it); setViewingId(null); setShowEditor(true); } },
  }, [actionItems]);

  // Activities of personal accounts (only listed with "Include private") sit in their own box in every group
  const personalIds = useMemo(() => new Set(accounts.filter((a) => a.is_personal).map((a) => a.id)), [accounts]);
  const isPersonalAccount = useCallback((id: number) => personalIds.has(id), [personalIds]);
  const privateBox = (items: ActionItem[]) => items.length === 0 ? null : (
    <div className="act-private-box" data-testid="private-box">
      <div className="act-private-head"><Lock className="w-3.5 h-3.5" aria-hidden="true" />Private<span>{items.length}</span><small>personal accounts</small></div>
      <div className="space-y-2.5">{items.map((item) => renderCard(item, false))}</div>
    </div>
  );
  const viewingItem = viewingId !== null ? actionItems.find((i) => i.id === viewingId) ?? (deepItem?.id === viewingId ? deepItem : null) : null;

  // Return-nav: if we arrived here from a note, navigate back to it
  const finishReturn = () => {
    if (returnTo === 'note' && returnNoteId && returnAccountId) {
      const noteId = returnNoteId;
      const accountId = returnAccountId;
      setReturnTo(null);
      setReturnNoteId(null);
      setReturnAccountId(null);
      navigate(`/?account=${accountId}&note=${noteId}`);
    }
  };

  const closeViewer = () => {
    setViewingId(null);
    finishReturn();
  };

  // After the editor closes, show the activity that was saved or edited in read mode again.
  const closeEditor = () => {
    setNewDraftAccount(null);
    const target = savedId ?? editingItem?.id ?? null;
    setShowEditor(false);
    setEditingItem(null);
    setSavedId(null);
    if (target !== null) setViewingId(target);
    else finishReturn();
  };

  const handleSave = async (itemData: {
    account_id: number | null;
    note_ids?: number[];
    title: string;
    description?: string | null;
    status?: ActionItemStatus;
    assigned_person_ids?: number[];
    due_date?: string | null;
    due_time?: string | null;
    due_end_time?: string | null;
    include_in_calendar?: boolean;
  }) => {
    try {
      const saved = editingItem ? await updateActionItem(editingItem.id, itemData) : await createActionItem(itemData);
      setSavedId(saved.id);
      // The editor decides when to close.
      loadActionItems();
      return saved;
    } catch (error) {
      console.error('Failed to save action item:', error);
      throw error;
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteActionItem(id);
      loadActionItems();
    } catch (error) {
      console.error('Failed to delete action item:', error);
    }
  };

  const handleArchive = async (item: ActionItem, archived: boolean) => {
    try {
      if (archived) await archiveActionItem(item.id);
      else await unarchiveActionItem(item.id);
      loadActionItems();
    } catch (error) {
      console.error('Failed to change archive status:', error);
      loadActionItems();
    }
  };

  const handleStatusChange = async (id: number, status: ActionItemStatus) => {
    // Optimistic: the stat tiles and groups should react instantly.
    setActionItems((prev) => prev.map((item) => (item.id === id ? { ...item, status } : item)));
    try {
      await updateActionItem(id, { status });
      loadActionItems();
    } catch (error) {
      console.error('Failed to update status:', error);
      loadActionItems();
    }
  };

  // Items after search, before status/due filters: the basis for the stat tiles.
  const searchedItems = useMemo(() => {
    const terms = searchQuery.toLowerCase().split(/\s+/).filter(Boolean);
    if (terms.length === 0) return actionItems;
    return actionItems.filter((item) => {
      const text = `${item.title} ${item.description ?? ''} ${(item.assigned_persons ?? []).map((p) => p.name).join(' ')}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    });
  }, [actionItems, searchQuery]);

  // The numbers in the header come from the server's one definition (open = open + in progress, not archived),
  // so they match the dock badge and the statistics; the chip next to the title counts the rows listed below.
  const [serverCounts, setServerCounts] = useState<ActivityCounts | null>(null);
  useEffect(() => {
    let cancelled = false;
    getActionItemCounts(includePrivate ? { include_private: true } : undefined)
      .then((c) => { if (!cancelled) setServerCounts(c); })
      .catch(() => { if (!cancelled) setServerCounts(null); });
    return () => { cancelled = true; };
  }, [includePrivate, actionItems]);
  const { openCount, openAccounts } = useMemo(() => {
    const open = actionItems.filter((i) => !i.is_archived && (i.status === 'open' || i.status === 'in_progress'));
    return { openCount: open.length, openAccounts: new Set(open.map((i) => i.account_id)).size };
  }, [actionItems]);

  const filteredItems = useMemo(() => {
    let items = searchedItems;
    if (filterStatuses.length > 0) items = items.filter((i) => filterStatuses.includes(i.status));
    if (dueFilter === 'overdue') items = items.filter(isOverdue);
    if (dueFilter === 'week') items = items.filter(isDueThisWeek);
    return items;
  }, [searchedItems, filterStatuses, dueFilter]);

  const accountNameOf = useCallback((id: number) => accounts.find((a) => a.id === id)?.name ?? `Account ${id}`, [accounts]);
  const groups = useMemo(() => groupItems(filteredItems, groupBy, accountNameOf), [filteredItems, groupBy, accountNameOf]);
  // "Show next 15": how many items each group lists (default one page)
  const [shownByGroup, setShownByGroup] = useState<Record<string, number>>({});
  // Completed and cancelled activities that are not archived yet: the "Archive done" button moves them all at once
  const doneToArchive = useMemo(() => filteredItems.filter((i) => isClosed(i.status) && !i.is_archived), [filteredItems]);
  const archiveDone = async () => {
    const ids = doneToArchive.map((i) => i.id);
    if (ids.length === 0) return;
    setActionItems((prev) => prev.map((i) => (ids.includes(i.id) ? { ...i, is_archived: true } : i)));
    try {
      await Promise.all(ids.map((id) => archiveActionItem(id)));
      showUndoToast({
        message: `Archived ${ids.length} done activit${ids.length === 1 ? 'y' : 'ies'}`,
        onUndo: async () => { await Promise.all(ids.map((id) => unarchiveActionItem(id))); loadActionItems(); },
      });
    } catch (error) {
      console.error('Failed to archive done activities:', error);
    }
    loadActionItems();
  };

  const accountOptions: FilterOption[] = useMemo(
    () =>
      [...accounts]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((account) => {
          const brand = getAccountBrand(account);
          return {
            id: account.id,
            label: account.name,
            leading: (
              <div className="p-1.5 rounded flex-shrink-0" style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined }}>
                <brand.Icon className="w-4 h-4" style={{ color: brand.iconColor || brand.bgColor || undefined }} />
              </div>
            ),
          };
        }),
    [accounts]
  );

  // Stand-in listed first in the owner picker: activities without any owner
  const ownerExtras = useMemo(() => [{ id: UNASSIGNED_ID, name: 'Unassigned', hint: 'Activities nobody owns yet' }], []);
  // "Only people on the selected accounts" in the owner picker
  const ownerScope = useMemo(() => {
    if (filterAccountIds.length === 0) return null;
    const chosen = accounts.filter((a) => filterAccountIds.includes(a.id));
    const ids = new Set(chosen.flatMap((a) => (a.assigned_persons ?? []).map((p) => p.id)));
    if (ids.size === 0) return null;
    return { ids: [...ids], label: chosen.length === 1 ? chosen[0].name : 'the selected accounts' };
  }, [accounts, filterAccountIds]);

  // Positions are only meaningful among active items, so reordering is off while archived ones are listed.
  const canReorder = viewMode === 'list' && groupBy === 'none' && orderBy === 'position' && !showArchived;
  // The stat tiles describe open work: archived activities never count there.
  const activeSearchedItems = useMemo(() => searchedItems.filter((i) => !i.is_archived), [searchedItems]);

  // Stable callbacks that always call the latest handler, so a memoised card is not re-rendered by every list update
  const latest = useRef({ handleEdit, handleDelete, handleStatusChange, handleArchive, navigate });
  latest.current = { handleEdit, handleDelete, handleStatusChange, handleArchive, navigate };
  const stable = useMemo(() => ({
    onEdit: (item: ActionItem) => latest.current.handleEdit(item),
    onDelete: (id: number) => latest.current.handleDelete(id),
    onStatusChange: (id: number, status: ActionItemStatus) => latest.current.handleStatusChange(id, status),
    onArchive: (item: ActionItem, archived: boolean) => latest.current.handleArchive(item, archived),
    onAccountClick: (accountId: number) => latest.current.navigate(`/accounts/${accountId}`),
  }), []);

  if (initialLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <AiBubbles variant="field" label="Loading activities" />
      </div>
    );
  }

  const shownOrder = () => groups.flatMap((g) => visibleItems(g.items, shownByGroup[g.key] ?? GROUP_PAGE_SIZE)).map((i) => i.id);
  const exitSelect = () => { setSelectMode(false); setSelection(sel.emptySelection); };

  const runBulk = async (opts: {
    action: Parameters<typeof bulkActionItems>[1];
    params?: Parameters<typeof bulkActionItems>[2];
    optimistic: (i: ActionItem) => ActionItem;
    verb: string;
    undo?: { action: Parameters<typeof bulkActionItems>[1]; params?: Parameters<typeof bulkActionItems>[2] };
  }) => {
    const ids = selection.ids.slice(0, sel.BULK_MAX);
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    const before = actionItems;
    setActionItems((prev) => prev.map((i) => (ids.includes(i.id) ? opts.optimistic(i) : i)));
    try {
      const answer = await bulkActionItems(ids, opts.action, opts.params);
      const okIds = answer.results.filter((r) => r.status === 'ok').map((r) => r.id);
      const message = sel.resultMessage('activity', opts.verb, answer).replace('activitys', 'activities');
      if (opts.undo && okIds.length > 0) {
        showUndoToast({ message, onUndo: async () => { await bulkActionItems(okIds, opts.undo!.action, opts.undo!.params); loadActionItems(); } });
      } else {
        showToast(message, answer.failed ? 'warning' : 'success');
      }
      const failed = answer.results.filter((r) => r.status === 'failed').map((r) => r.id);
      if (failed.length === 0) exitSelect(); else setSelection({ ids: failed, anchor: null });
    } catch {
      setActionItems(before);
      showToast('The bulk action failed. Nothing was changed.', 'error');
    } finally {
      setBulkBusy(false);
      loadActionItems();
    }
  };

  const renderCard = (item: ActionItem, draggable: boolean) => {
    const card = renderPlainCard(item, draggable);
    if (!selectMode || viewMode !== 'list') return card;
    const picked = selection.ids.includes(item.id);
    return (
      <div key={item.id} className={`bulk-pick${picked ? ' is-picked' : ''}`}
        onClickCapture={(e) => {
          if ((e.target as HTMLElement).closest('.bulk-box')) return;
          if (e.shiftKey || e.metaKey || e.ctrlKey) { e.preventDefault(); e.stopPropagation(); setSelection((cur) => sel.click(cur, item.id, shownOrder(), { shift: e.shiftKey })); }
        }}
        onKeyDown={(e) => { if (e.key === 'x' && e.target === e.currentTarget) { e.preventDefault(); setSelection((cur) => sel.toggle(cur, item.id)); } }}
        tabIndex={0}>
        <button type="button" role="checkbox" aria-checked={picked} aria-label={`Select ${item.title}`} className="bulk-box"
          onClick={(e) => setSelection((cur) => sel.click(cur, item.id, shownOrder(), { shift: e.shiftKey }))}>
          {picked && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
        </button>
        {card}
      </div>
    );
  };

  const renderPlainCard = (item: ActionItem, draggable: boolean) => (
    <ActionItemCard
      key={item.id}
      item={item}
      accounts={accounts}
      onEdit={stable.onEdit}
      onDelete={stable.onDelete}
      onStatusChange={stable.onStatusChange}
      onArchive={stable.onArchive}
      onAccountClick={stable.onAccountClick}
      maskAccountNames={maskAccountNames}
      draggable={draggable}
    />
  );

  const selectClass =
    'pl-3 pr-8 py-2 rounded-lg border border-apple-gray-300 bg-surface text-sm text-apple-gray-700 hover:border-apple-gray-400 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent';

  return (
    <div className="min-h-screen bg-apple-gray-50 act-page">
      <TopNav />

      <div className="max-w-7xl mx-auto px-6 py-6 space-y-5 act-wrap">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 act-head">
          <div className="flex items-center gap-3">
            <p className="act-date">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
            <h1 className="text-2xl font-semibold text-apple-gray-900">Activities</h1>
            <span className="px-2.5 py-1 rounded-full bg-apple-gray-200 text-apple-gray-700 text-xs font-medium">
              {shownLabel(filteredItems.length, actionItems.length)}
            </span>
          </div>
          <p className="act-sub basis-full order-last m-0">
            {serverCounts
              ? activitiesSubtitle(serverCounts, serverCounts.open_accounts)
              : activitiesSubtitle({ open: openCount, overdue: 0, archived: 0 }, openAccounts)}
          </p>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-1 bg-apple-gray-100 rounded-lg p-1 act-seg">
              {([
                { mode: 'list', label: 'List', Icon: LayoutList },
                { mode: 'kanban', label: 'Board', Icon: LayoutGrid },
                { mode: 'calendar', label: 'Calendar', Icon: CalendarDays },
              ] as const).map(({ mode, label, Icon }) => (
                <button
                  key={mode}
                  onClick={() => setViewMode(mode)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                    viewMode === mode ? 'bg-surface text-apple-gray-900 shadow-sm' : 'text-apple-gray-600 hover:text-apple-gray-900'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>

            <button type="button" className="act-feed" title="Activities that repeat: weekly calls, monthly reports" onClick={() => setShowRecurring(true)}>
              <Repeat className="w-4 h-4" />
              Recurring
            </button>
            {icsEnabled && (
              <button type="button" className="act-feed" onClick={() => setShowFeed((v) => !v)} aria-expanded={showFeed}>
                <CalendarPlus className="w-4 h-4" />
                Calendar feed
              </button>
            )}
            <button
              className={`p-2 rounded-lg transition-colors ${
                maskAccountNames
                  ? 'bg-apple-gray-700 text-white hover:bg-apple-gray-800'
                  : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
              }`}
              onClick={handleMaskToggle}
              title={maskAccountNames ? 'Show account names' : 'Hide account names (privacy mode)'}
            >
              {maskAccountNames ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>

            <button
              onClick={() => handleCreate()}
              className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium flex items-center gap-2 shadow-sm act-new"
            >
              <Plus className="w-4 h-4" />
              New Action
            </button>
          </div>
        </div>

        {icsEnabled && showFeed && (
          <div className="act-feed-box"><ActivityCalendarBox activityId={null} hasDueDate={false} feedOnly /></div>
        )}

        {/* At-a-glance summary, clickable as quick filters */}
        <ActivityStats
          items={activeSearchedItems}
          filterStatuses={filterStatuses}
          dueFilter={dueFilter}
          onToggleStatus={toggleStatusFilter}
          onDueFilter={setDueFilter}
        />

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-2 act-filters">
          <div className="relative flex-1 min-w-[16rem]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
            <input
              type="text"
              className="w-full pl-9 pr-9 py-2 rounded-lg border border-apple-gray-300 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent text-sm bg-surface"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, description or owner..."
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-apple-gray-400 hover:text-apple-gray-600"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <PersonPicker
            label="Owner"
            icon={<User className="w-4 h-4" />}
            persons={persons}
            selectedIds={filterPersonIds}
            onChange={setFilterPersonIds}
            extraOptions={ownerExtras}
            scope={ownerScope}
            title="Filter by owner"
            noneMeans="None selected: all owners are shown"
          />
          <FilterPicker
            label="Account"
            icon={<Building2 className="w-4 h-4" />}
            options={accountOptions}
            selectedIds={filterAccountIds}
            onToggle={toggleAccountFilter}
            onClear={() => setFilterAccountIds([])}
            searchPlaceholder="Search accounts..."
          />

          {viewMode === 'list' && (
            <label className="inline-flex items-center gap-2 text-xs text-apple-gray-500">
              Group
              <BxSelect value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)} className={selectClass}>
                <option value="none">None</option>
                <option value="due">Due date (Overdue, Today, This week, Later)</option>
                <option value="status">Status</option>
                <option value="owner">Owner</option>
                <option value="account">Account</option>
              </BxSelect>
            </label>
          )}
          <label className="inline-flex items-center gap-2 text-xs text-apple-gray-500">
            Sort
            <BxSelect value={orderBy} onChange={(e) => setOrderBy(e.target.value as OrderBy)} className={selectClass}>
              <option value="position">Manual order</option>
              <option value="due_date">Due date</option>
              <option value="created_at">Newest</option>
            </BxSelect>
          </label>

          <button
            type="button"
            role="switch"
            aria-checked={showArchived}
            onClick={() => setShowArchived((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-sm transition-colors ${
              showArchived
                ? 'border-primary bg-primary/10 text-primary font-medium'
                : 'border-apple-gray-300 bg-surface text-apple-gray-700 hover:border-apple-gray-400'
            }`}
            title={showArchived ? 'Hide archived activities' : 'Also list archived activities'}
          >
            <Archive className="w-4 h-4" />
            Show archived
          </button>

          {doneToArchive.length > 0 && (
            <button type="button" onClick={() => void archiveDone()}
              className="inline-flex items-center gap-1.5 rounded-full border border-apple-gray-200 bg-surface px-3 py-1.5 text-xs font-medium text-apple-gray-700 hover:bg-apple-gray-100"
              title="Move every completed and cancelled activity in this list to the archive (you can undo it)">
              <Archive className="w-4 h-4" />
              Archive done ({doneToArchive.length})
            </button>
          )}

          {viewMode === 'list' && (
            <button type="button" className="nm-selbtn" aria-pressed={selectMode} onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
              title="Select activities: Shift-click for a range, x toggles, Esc clears">
              <CheckSquare className="w-3.5 h-3.5" />Select
            </button>
          )}

          <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} />

        </div>

        <FilterChips
          chips={chips}
          onRemove={removeChip}
          onClearAll={clearFilters}
          trailing={<ActivityViewsMenu current={currentViewFilters} onApply={applyView} />}
        />

        {/* Results */}
        <div ref={listRef} tabIndex={-1} data-hotkey-list aria-label="Activities" className="outline-none">
        {viewMode === 'calendar' ? (
          <ActivityCalendar
            items={filteredItems}
            onOpen={handleEdit}
            onMove={handleMoveDue}
            accountName={accountNameOf}
            initialView={calendarView}
            onViewChange={(v) => { setCalendarView(v); setString('activityCalendarView', v); }}
          />
        ) : viewMode === 'kanban' ? (
          <KanbanBoard
            actionItems={filteredItems}
            onUpdate={async (item) => {
              await updateActionItem(item.id, { status: item.status });
              loadActionItems();
            }}
            onDelete={handleDelete}
            onEdit={handleEdit}
            onArchive={handleArchive}
            accounts={accounts}
            maskAccountNames={maskAccountNames}
            onAdd={handleCreate}
            onPositionUpdate={async (id, position) => {
              await updateActionItemPosition(id, position);
            }}
            orderBy={orderBy}
            filterStatuses={filterStatuses}
            isPersonal={isPersonalAccount}
          />
        ) : canReorder ? (
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={splitPrivate(filteredItems, isPersonalAccount).business.map((item) => item.id)} strategy={verticalListSortingStrategy}>
              <div className="space-y-2.5">{splitPrivate(filteredItems, isPersonalAccount).business.map((item) => renderCard(item, true))}</div>
            </SortableContext>
            {privateBox(splitPrivate(filteredItems, isPersonalAccount).personal)}
          </DndContext>
        ) : (
          <div className="space-y-6">
            {groups.map((group) => {
              const collapsed = collapsedGroups.has(group.key);
              const grouped = groupBy !== 'none' || group.key === ARCHIVED_GROUP_KEY;
              return (
                <section key={group.key} className={`act-grp act-grp-${group.key.replace(/[^a-z0-9_-]/gi, '')}${grouped ? ' is-grouped' : ''}${collapsed ? ' is-collapsed' : ''}`}>
                  {grouped && (
                    <button
                      type="button"
                      onClick={() =>
                        setCollapsedGroups((prev) => {
                          const next = new Set(prev);
                          next.has(group.key) ? next.delete(group.key) : next.add(group.key);
                          return next;
                        })
                      }
                      className="act-grp-head w-full flex items-center gap-2.5 mb-2 text-left group/header"
                    >
                      {collapsed ? (
                        <ChevronRight className="w-4 h-4 text-apple-gray-400" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-apple-gray-400" />
                      )}
                      <span className={`w-2.5 h-2.5 rounded-full ${group.accent}`} />
                      <span className={`text-sm font-semibold text-apple-gray-900${groupBy === 'account' && group.key !== ARCHIVED_GROUP_KEY ? ' acct-name' : ''}`}>{group.label}</span>
                      {group.hint && <span className="text-xs text-apple-gray-500 capitalize">{group.hint}</span>}
                      <span className="px-2 py-0.5 rounded-full bg-apple-gray-200 text-apple-gray-700 text-xs font-medium">
                        {group.items.length}
                      </span>
                      <span className="flex-1 h-px bg-apple-gray-200" />
                    </button>
                  )}
                  {!collapsed && (() => {
                    const shown = shownByGroup[group.key] ?? GROUP_PAGE_SIZE;
                    const split = splitPrivate(visibleItems(group.items, shown), isPersonalAccount);
                    const more = group.items.length - shown;
                    return (
                      <div className="act-grp-list space-y-2.5">
                        {split.business.map((item) => renderCard(item, false))}
                        {privateBox(split.personal)}
                        {more > 0 && (
                          <div className="act-more flex items-center gap-2">
                            <button type="button" className="act-more-btn rounded-full border border-apple-gray-200 bg-surface px-3 py-1.5 text-xs font-medium text-apple-gray-700 hover:bg-apple-gray-100"
                              onClick={() => setShownByGroup((prev) => ({ ...prev, [group.key]: shown + GROUP_PAGE_SIZE }))}>
                              Show next {Math.min(GROUP_PAGE_SIZE, more)} <span className="text-apple-gray-400">({more} more)</span>
                            </button>
                            <button type="button" className="text-xs text-apple-gray-500 hover:text-apple-gray-800"
                              onClick={() => setShownByGroup((prev) => ({ ...prev, [group.key]: group.items.length }))}>Show all</button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </section>
              );
            })}
          </div>
        )}
        </div>

        {filteredItems.length === 0 && (
          <div className="text-center py-16 bg-surface rounded-xl border border-dashed border-apple-gray-300">
            <ClipboardList className="w-10 h-10 mx-auto mb-3 text-apple-gray-300" />
            <p className="text-apple-gray-700 font-medium mb-1">
              {hasActiveFilters ? 'No activities match these filters' : 'No activities yet'}
            </p>
            <p className="text-sm text-apple-gray-500 mb-4">
              {hasActiveFilters ? 'Try removing a filter to see more.' : 'Create your first action to get started.'}
            </p>
            {hasActiveFilters ? (
              <button
                onClick={clearFilters}
                className="px-4 py-2 bg-apple-gray-200 text-apple-gray-800 rounded-lg hover:bg-apple-gray-300 transition-colors text-sm font-medium"
              >
                Clear filters
              </button>
            ) : (
              <button
                onClick={() => handleCreate()}
                className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors shadow-sm text-sm font-medium"
              >
                Create Action Item
              </button>
            )}
          </div>
        )}
      </div>

      {selectMode && viewMode === 'list' && selection.ids.length > 0 && (
        <BulkActionBar
          kind="activities"
          fixed
          count={selection.ids.length}
          allInView={sel.allInViewSelected(selection, shownOrder())}
          busy={bulkBusy}
          persons={persons}
          accounts={accounts}
          onToggleAll={() => setSelection((cur) => sel.toggleAllInView(cur, shownOrder()))}
          onClear={exitSelect}
          onArchive={() => void runBulk({ action: 'archive', optimistic: (i) => ({ ...i, is_archived: true }), verb: 'Archived', undo: { action: 'unarchive' } })}
          onUnarchive={actionItems.some((i) => selection.ids.includes(i.id) && i.is_archived)
            ? () => void runBulk({ action: 'unarchive', optimistic: (i) => ({ ...i, is_archived: false }), verb: 'Restored' }) : undefined}
          onAssign={(personId, remove) => void runBulk({ action: remove ? 'unassign_person' : 'assign_person', params: { person_id: personId }, verb: remove ? 'Unassigned' : 'Assigned', optimistic: (i) => i })}
          onStatus={(status) => void runBulk({ action: 'set_status', params: { status }, verb: 'Updated', optimistic: (i) => ({ ...i, status }) })}
          onDueDate={(due) => void runBulk({ action: 'set_due_date', params: { due_date: due }, verb: 'Updated', optimistic: (i) => ({ ...i, due_date: due ?? undefined }) })}
          onMove={(accountId) => void runBulk({ action: 'move', params: { account_id: accountId }, verb: 'Moved', optimistic: (i) => ({ ...i, account_id: accountId }) })}
        />
      )}

      {showRecurring && (
        <RecurringActivities
          accounts={accounts}
          includePrivate={includePrivate}
          accountId={filterAccountIds.length === 1 ? filterAccountIds[0] : undefined}
          onClose={() => setShowRecurring(false)}
        />
      )}

      {showEditor && (
        <ActionItemEditor
          item={editingItem}
          draft={!editingItem && newDraftAccount ? { title: '', account_id: newDraftAccount, note_ids: [], assigned_person_ids: [], customer_ids: [], ai_generated: false } : null}
          accounts={accounts}
          defaultStatus={newStatus}
          onSave={handleSave}
          onArchiveChange={() => loadActionItems()}
          onDelete={async (id) => { await handleDelete(id); closeEditor(); }}
          onClose={closeEditor}
        />
      )}

      {viewingItem && !showEditor && (
        <ActionItemViewer
          item={viewingItem}
          accounts={accounts}
          onEdit={() => {
            setEditingItem(viewingItem);
            setViewingId(null);
            setShowEditor(true);
          }}
          onClose={closeViewer}
          onUpdated={(saved) => setActionItems((prev) => prev.map((i) => (i.id === saved.id ? { ...i, ...saved } : i)))}
        />
      )}
    </div>
  );
}

export default ActivityDashboard;
