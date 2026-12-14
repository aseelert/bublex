import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useElementWidth } from '../../hooks/useElementWidth';
import {
  Plus,
  MessageSquare,
  Sparkles,
  Users,
  ChevronDown,
  ChevronRight,
  CalendarPlus,
  ArrowDownUp,
  CalendarClock,
  GripVertical as GripIcon,
  Archive,
  Link2,
  Users2 as PeopleIcon,
  Target,
  ListChecks,
  Image as PicturesIcon,
  ArrowRight,
  Ban,
  BookOpen,
  Copy,
  CheckSquare,
  MoreHorizontal,
  Check,
  GitMerge,
  Lock,
  Layers,
  type LucideIcon,
} from 'lucide-react';
import { DndContext, DragOverlay, closestCenter, pointerWithin, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragStartEvent } from '@dnd-kit/core';
import { arrayMove, SortableContext, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { getAccountNotesPage, getNote, updateNotePosition, getAccounts, getPersons, bulkNotes } from '../../services/api';
import BulkActionBar from '../common/BulkActionBar';
import { useTagOptions } from '../../hooks/useTagOptions';
import * as sel from '../../utils/selection/selection';
import NoteMergeSheet from './NoteMergeSheet';
import { showToast } from '../common/Toast';
import { canMerge } from '../../utils/noteMerge';
import { useNotifications } from '../../hooks/useNotifications';
import { DEFAULT_STALE_DAYS } from '../../utils/opportunity/pipeline';
import { staleOpportunityCount } from '../../utils/opportunity/accountStale';
import { ACCOUNT_SECTIONS, accountSectionCounts, type AccountSection } from '../../utils/account/accountPanel';
import { getNoteLinks, stackNote, unstackNote, type NoteLink } from '../../services/api/note-links.api';
import NoteStackFrame from './NoteStackFrame';
import WindowedItem, { WindowRootContext } from './WindowedItem';
import { shouldVirtualize } from '../../utils/layout/listWindow';
import StackOrMergeDialog from './StackOrMergeDialog';
import { STACKED, buildStackItems, initialSort, stackParents, stackRoot, wouldLoop, type StackEntry } from '../../utils/notes/noteStacks';
import { showUndoToast } from '../common/UndoToast';
import AiBubbles from '../common/AiBubbles';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { getAccountBrand } from '../../utils/account';
import CompactNoteCard from '../notes/CompactNoteCard';
import RelatedNotesPanel, { RelatedLine } from './RelatedNotesPanel';
import LineageModal from './LineageModal';
import { useListHotkeys } from '../../hooks/useListHotkeys';
import { useIsActiveTab } from '../../contexts/PageTabsContext';
import SinceLastVisitCard from './SinceLastVisitCard';
import { neighboursOf } from '../../utils/noteNeighbours';
import { groupByDate, parseCollapsed } from '../../utils/noteDateGroups';
import { useLayoutContext } from '../../contexts/LayoutContext';
import { AvatarStack } from '../activities/PersonAvatar';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { usePersonalSourcesEnabled } from '../personal-sources/usePersonalSourcesEnabled';
import {
  NOTES_PAGE_SIZE,
  displayTotal,
  fetchNotePages,
  loadMoreLabel,
  remainingNotes,
  reloadTarget,
} from '../../utils/notes/notePaging';
import type { Account, Note, Person } from '../../types';
import { getString, setString } from '../../utils/storage';

type NoteListItem =
  | { type: 'single'; note: Note }
  | { type: 'group'; id: string; notes: Note[] }
  | { type: 'stack'; id: string; head: Note; entries: StackEntry<Note>[] };

const STACK_LINK_TYPES = new Set(['related', 'follows', 'blocks', 'references', 'duplicate', 'stacked']);

/** All notes of an item (a single note, a related-notes group or a stack). */
const itemNotes = (item: NoteListItem): Note[] =>
  item.type === 'single' ? [item.note] : item.type === 'group' ? item.notes : [item.head, ...item.entries.map(e => e.note)];
/** The note that stands for the item (its date places it in the list). */
const itemLead = (item: NoteListItem): Note => (item.type === 'single' ? item.note : item.type === 'group' ? item.notes[0] : item.head);

// Creation date: editing a note never moves it in the list or in its group.
const noteTimestamp = (note: Note) =>
  new Date(note.created_at || note.updated_at || 0).getTime();

/** Notes deeper than this are no longer indented further (the list column is narrow). From level 4 on the step is smaller. */
const MAX_THREAD_DEPTH = 8;

interface ThreadEntry {
  note: Note;
  depth: number;
  linkType: string;
  verb: string;
  parent: Note;
}

const LINK_META: Record<string, { Icon: LucideIcon; label: string }> = {
  related: { Icon: Link2, label: 'Related' },
  follows: { Icon: ArrowRight, label: 'Follows' },
  blocks: { Icon: Ban, label: 'Blocks' },
  references: { Icon: BookOpen, label: 'References' },
  duplicate: { Icon: Copy, label: 'Duplicate' },
  stacked: { Icon: Layers, label: 'Stacked' },
};

// Wording from the viewpoint of `note`, the note being described next to its parent.
function relationVerb(link: NoteLink, noteId: number): string {
  const isSource = link.source_note_id === noteId;
  switch (link.link_type) {
    case 'follows': return isSource ? 'Followed by' : 'Follows';
    case 'blocks': return isSource ? 'Blocked by' : 'Blocks';
    case 'references': return isSource ? 'References' : 'Referenced by';
    case 'duplicate': return 'Duplicate of';
    case 'stacked': return isSource ? 'Has under it' : 'Stacked under';
    default: return 'Related to';
  }
}

// Latest note is the head; the rest hang off it as a lineage tree (BFS discovery edge = parent).
function buildThread(notes: Note[], links: NoteLink[]): ThreadEntry[] {
  const [head, ...rest] = notes;
  const byId = new Map(notes.map(note => [note.id, note]));
  const adjacency = new Map<number, NoteLink[]>();
  links.filter(link => STACK_LINK_TYPES.has(link.link_type)).forEach(link => {
    if (!byId.has(link.source_note_id) || !byId.has(link.target_note_id)) return;
    [link.source_note_id, link.target_note_id].forEach(id =>
      adjacency.set(id, [...(adjacency.get(id) ?? []), link])
    );
  });

  const children = new Map<number, ThreadEntry[]>();
  const seen = new Set<number>([head.id]);
  const depthOf = new Map<number, number>([[head.id, 0]]);
  const queue = [head.id];
  while (queue.length) {
    const currentId = queue.shift()!;
    const current = byId.get(currentId)!;
    const next = (adjacency.get(currentId) ?? [])
      .map(link => ({ link, other: byId.get(link.source_note_id === currentId ? link.target_note_id : link.source_note_id)! }))
      .filter(({ other }) => !seen.has(other.id))
      .sort((a, b) => noteTimestamp(b.other) - noteTimestamp(a.other));
    next.forEach(({ link, other }) => {
      if (seen.has(other.id)) return;
      seen.add(other.id);
      const depth = Math.min((depthOf.get(currentId) ?? 0) + 1, MAX_THREAD_DEPTH);
      depthOf.set(other.id, depth);
      children.set(currentId, [
        ...(children.get(currentId) ?? []),
        { note: other, depth, linkType: link.link_type, verb: relationVerb(link, other.id), parent: current },
      ]);
      queue.push(other.id);
    });
  }

  const ordered: ThreadEntry[] = [];
  const walk = (id: number) => (children.get(id) ?? []).forEach(entry => {
    ordered.push(entry);
    walk(entry.note.id);
  });
  walk(head.id);
  // Notes without a usable link path (should not happen) still show up.
  rest.filter(note => !seen.has(note.id)).forEach(note =>
    ordered.push({ note, depth: 1, linkType: 'related', verb: 'Related to', parent: head })
  );
  return ordered;
}

function buildGroupedNoteItems(notes: Note[], links: NoteLink[]): NoteListItem[] {
  if (notes.length === 0) return [];

  const noteIds = new Set(notes.map(note => note.id));
  const parent = new Map<number, number>();

  const find = (id: number): number => {
    const current = parent.get(id);
    if (current === undefined) {
      parent.set(id, id);
      return id;
    }
    if (current === id) return id;
    const root = find(current);
    parent.set(id, root);
    return root;
  };

  const union = (a: number, b: number) => {
    if (!noteIds.has(a) || !noteIds.has(b)) return;
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };

  notes.forEach(note => find(note.id));

  links
    .filter(link => STACK_LINK_TYPES.has(link.link_type))
    .forEach(link => union(link.source_note_id, link.target_note_id));

  const grouped = new Map<number, Note[]>();
  notes.forEach(note => {
    const root = find(note.id);
    grouped.set(root, [...(grouped.get(root) ?? []), note]);
  });

  const emitted = new Set<number>();
  const items: NoteListItem[] = [];

  notes.forEach(note => {
    const root = find(note.id);
    if (emitted.has(root)) return;

    const groupNotes = [...(grouped.get(root) ?? [note])].sort((a, b) => {
      const byTime = noteTimestamp(b) - noteTimestamp(a);
      if (byTime !== 0) return byTime;
      return b.id - a.id;
    });
    emitted.add(root);

    if (groupNotes.length > 1) {
      items.push({
        type: 'group',
        id: groupNotes.map(groupNote => groupNote.id).join('-'),
        notes: groupNotes,
      });
    } else {
      items.push({ type: 'single', note });
    }
  });

  return items;
}

function RelatedNoteStack({
  notes,
  selectedNoteId,
  expanded,
  onToggle,
  primary,
  thread,
  renderNote,
  onSelectNote,
}: {
  notes: Note[];
  selectedNoteId: number | null;
  expanded: boolean;
  onToggle: () => void;
  primary: ReactNode;
  thread: ThreadEntry[];
  renderNote: (note: Note) => ReactNode;
  onSelectNote: (note: Note) => void;
}) {
  const isSelected = notes.some(note => note.id === selectedNoteId);
  const hiddenCount = Math.max(notes.length - 1, 0);
  const typeCounts = Object.keys(LINK_META)
    .map(type => ({ type, count: thread.filter(entry => entry.linkType === type).length }))
    .filter(entry => entry.count > 0);

  // The thread is a tree: every note sits inside the branch of the note it was reached from, so its
  // line and dot start at that note's card instead of at one rail shared by all notes.
  const childrenOf = new Map<number, ThreadEntry[]>();
  thread.forEach(entry => childrenOf.set(entry.parent.id, [...(childrenOf.get(entry.parent.id) ?? []), entry]));
  const renderBranch = (parentId: number, parentDepth: number): ReactNode => {
    const entries = childrenOf.get(parentId);
    if (!entries) return null;
    return (
      <div className={`note-thread-branch${parentDepth === 0 ? ' is-root' : ''}${parentDepth >= 4 ? ' is-deep' : ''}${parentDepth >= MAX_THREAD_DEPTH ? ' is-flat' : ''}`}>
        {entries.map(({ note, depth, linkType, verb, parent }) => {
          const { Icon } = LINK_META[linkType] ?? LINK_META.related;
          return (
            <div key={note.id} className="note-thread-item" data-link-type={linkType}>
              <button
                type="button"
                className="note-thread-link"
                onClick={() => onSelectNote(parent)}
                title={`${verb}: ${parent.title}`}
              >
                <Icon className="w-2.5 h-2.5 flex-none" />
                <b>{verb}</b>
                <span>{parent.title}</span>
              </button>
              <div className="note-thread-card">{renderNote(note)}</div>
              {renderBranch(note.id, depth)}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className={`note-stack ${isSelected ? 'selected' : ''} ${expanded ? 'expanded' : ''}`}>
      <div className="note-stack-primary">
        {primary}
      </div>
      <button
        type="button"
        className="note-stack-toggle"
        onClick={onToggle}
        aria-expanded={expanded}
        title={expanded ? 'Collapse related notes' : `Show ${notes.length} related notes`}
      >
        <span className="note-stack-toggle-text">
          {expanded ? 'Hide related notes' : `${hiddenCount} more related ${hiddenCount === 1 ? 'note' : 'notes'}`}
        </span>
        {!expanded && (
          <span className="note-stack-types" aria-hidden="true">
            {typeCounts.map(({ type, count }) => {
              const { Icon } = LINK_META[type];
              return (
                <span key={type} className="note-stack-type" data-link-type={type}>
                  <Icon className="w-2.5 h-2.5" />
                  {count > 1 && count}
                </span>
              );
            })}
          </span>
        )}
        {expanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
      </button>
      {expanded && (
        <div className="note-stack-cards">
          {renderBranch(notes[0]?.id, 0)}
        </div>
      )}
    </div>
  );
}

interface NotesListPanelProps {
  account: Account | null;
  selectedNoteId: number | null;
  onNoteSelect: (note: Note) => void;
  /** Open the editor for a note (the e shortcut in the list). */
  onNoteEdit?: (note: Note) => void;
  onNewNote: () => void;
  onToggleAIChat: () => void;
  /** Show the account page in the content area (optionally scrolled to a block). */
  onOpenAccountPage?: (section?: string) => void;
  accountPageOpen?: boolean;
  /** Bubble: the open section of the account panel in the note view (null = closed), and how to open one. */
  accountSection?: AccountSection | null;
  onOpenAccountSection?: (section: AccountSection) => void;
  refreshTrigger: number;
  maskAccountNames: boolean;
  onAccountUpdate: (account: Account) => void;
}

/**
 * A note card that can be dragged onto another card (date order): the target gets a frame and a hint, and
 * dropping asks whether to stack or merge. A short click still opens the note (the drag starts after 6 px).
 */
function DragDropCard({ note, children }: { note: Note; children: ReactNode }) {
  const drag = useDraggable({ id: `note-${note.id}`, data: { noteId: note.id } });
  const drop = useDroppable({ id: `note-${note.id}`, data: { noteId: note.id } });
  const setRef = (el: HTMLElement | null) => { drag.setNodeRef(el); drop.setNodeRef(el); };
  const over = drop.isOver && !drag.isDragging;
  return (
    <div ref={setRef} {...drag.listeners} data-note-drop={note.id}
      className={`ndrop${drag.isDragging ? ' is-dragging' : ''}${over ? ' is-over' : ''}`}>
      {children}
      {over && <span className="ndrop-hint" aria-hidden="true"><Layers /> Drop to stack or merge</span>}
    </div>
  );
}

function SortableNoteCard({
  note,
  isSelected,
  onNoteSelect,
  accountBrandColor,
  maskAccountNames,
  accounts,
}: {
  note: Note;
  isSelected: boolean;
  onNoteSelect: (note: Note) => void;
  accountBrandColor: string;
  maskAccountNames: boolean;
  accounts: Account[];
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: note.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div ref={setNodeRef} style={style}>
      <CompactNoteCard
        note={note}
        isSelected={isSelected}
        onClick={() => onNoteSelect(note)}
        dragHandleProps={{ ...attributes, ...listeners }}
        accountBrandColor={accountBrandColor}
        maskAccountNames={maskAccountNames}
        accounts={accounts}
      />
    </div>
  );
}

const SECTION_ICON: Record<AccountSection, LucideIcon> = {
  people: PeopleIcon,
  opportunities: Target,
  activities: ListChecks,
  pictures: PicturesIcon,
  links: Link2,
};

const SORT_OPTIONS = [
  { key: 'custom', label: 'Custom', hint: 'Your own order (drag to reorder)', Icon: GripIcon },
  { key: 'created', label: 'Created', hint: 'Newest created first', Icon: CalendarPlus },
  { key: 'updated', label: 'Updated', hint: 'Recently updated first', Icon: CalendarClock },
] as const;

function NotesListPanel({
  account,
  selectedNoteId,
  onNoteSelect,
  onNoteEdit,
  onNewNote,
  onToggleAIChat,
  onOpenAccountPage,
  accountPageOpen = false,
  accountSection = null,
  onOpenAccountSection,
  refreshTrigger,
  maskAccountNames,
}: NotesListPanelProps) {
  const featureEnabled = useFeatureFlags();
  const { feed: todayFeed } = useNotifications(true);
  const staleDays = todayFeed?.thresholds.stale_opportunity_days ?? DEFAULT_STALE_DAYS;
  const [notes, setNotes] = useState<Note[]>([]);
  const personalSources = usePersonalSourcesEnabled();
  const [noteLinks, setNoteLinks] = useState<NoteLink[]>([]);
  const { layout } = useLayoutContext();
  const bx = layout === 'bubble';
  const listRef = useRef<HTMLDivElement>(null);
  const notesById = useRef(new Map<number, Note>());
  notesById.current = new Map(notes.map(n => [n.id, n]));
  useListHotkeys(listRef, {
    label: 'notes',
    enabled: useIsActiveTab(),
    onOpen: (id) => { const n = notesById.current.get(id); if (n) onNoteSelect(n); },
    onEdit: onNoteEdit ? (id) => { const n = notesById.current.get(id); if (n) onNoteEdit(n); } : undefined,
  });
  // Bubble: the compact related-notes panel under one card (anchor) and the chain of centred notes
  const [related, setRelated] = useState<{ anchor: number; trail: number[] } | null>(null);
  const [lineageFor, setLineageFor] = useState<number | null>(null);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  useEscapeClose(() => setSortMenuOpen(false), sortMenuOpen);
  const [moreOpen, setMoreOpen] = useState(false);
  // Esc closes the sort and "more" menus (keyboard users were stuck behind their backdrop)
  useEscapeClose(() => setMoreOpen(false), moreOpen);
  const toolRef = useRef<HTMLDivElement>(null);
  const toolWidth = useElementWidth(toolRef, account?.id);
  /** Under this width Select and Chat move into the "more" menu so New and the sort control never clip. */
  const toolbarNarrow = toolWidth > 0 && toolWidth < 330;
  const [loading, setLoading] = useState(false);
  // Paging: the API sends at most 50 notes per call; `total` is what the account really holds.
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadedAccountId = useRef<number | null>(null);
  const loadedCount = useRef(0);
  const requestId = useRef(0);
  const scrolledFor = useRef<number | null>(null);
  const noteAccountCache = useRef(new Map<number, number | null>());
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showArchived, setShowArchived] = useState(false);
  // Select mode: tick notes to merge or archive them together
  const [selectMode, setSelectMode] = useState(false);
  // Date groups (Today, Yesterday ...) the user folded away, remembered per browser
  const [collapsedDates, setCollapsedDates] = useState<Set<string>>(() => parseCollapsed(getString('notesDateCollapsed')));
  // which note was open when a group was folded (so folding the group of the open note sticks)
  const foldedWith = useRef(new Map<string, number | null>());
  const toggleDateGroup = (key: string) => setCollapsedDates(prev => {
    const next = new Set(prev);
    if (next.has(key)) { next.delete(key); foldedWith.current.delete(key); }
    else { next.add(key); foldedWith.current.set(key, selectedNoteId ?? null); }
    setString('notesDateCollapsed', JSON.stringify([...next]));
    return next;
  });
  const [selection, setSelection] = useState<sel.SelectionState>(sel.emptySelection);
  const pickedIds = selection.ids;
  const [allPersons, setAllPersons] = useState<Person[]>([]);
  const { options: tagChoices } = useTagOptions([]);
  const [mergeOpen, setMergeOpen] = useState(false);
  // Keep only ids that still exist (another account, deleted) and load the people once select mode starts
  useEffect(() => { setSelection(cur => sel.prune(cur, notes.map(n => n.id))); }, [notes]);
  useEffect(() => {
    if (selectMode && allPersons.length === 0) getPersons().then(setAllPersons).catch(() => undefined);
  }, [selectMode]); // eslint-disable-line react-hooks/exhaustive-deps
  // Esc leaves select mode (unless the user is typing in a field)
  useEffect(() => {
    if (!selectMode) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !sel.isTypingTarget(e.target)) { setSelectMode(false); setSelection(sel.emptySelection); }; };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [selectMode]);

  const [bulkBusy, setBulkBusy] = useState(false);
  // Drag a card onto another one (date order): ask whether to stack or merge
  const [dragId, setDragId] = useState<number | null>(null);
  // a grip reorder (Custom order) is running: every card stays mounted so the sortable can measure them
  const [reordering, setReordering] = useState(false);
  const [dropAsk, setDropAsk] = useState<{ dragged: Note; target: Note } | null>(null);
  const [dragMerge, setDragMerge] = useState<Note[] | null>(null);
  // Stacks the user opened, remembered per browser (a stack holding the open note opens by itself)
  const [openStacks, setOpenStacks] = useState<Set<string>>(() => parseCollapsed(getString('notesStacksOpen')));
  const toggleStack = (id: string, isOpen: boolean) => setOpenStacks(prev => {
    const next = new Set(prev);
    if (isOpen) next.delete(id); else next.add(id);
    setString('notesStacksOpen', JSON.stringify([...next]));
    return next;
  });
  const [closedSelectedStacks, setClosedSelectedStacks] = useState<Map<string, number | null>>(new Map());
  // Explicit user choice per stack; a stack with the selected note defaults to open. The choice is
  // remembered with the note that was selected at the time, so selecting another note hidden in the
  // stack (e.g. by clicking a Related Notes link) opens it again instead of keeping it collapsed.
  const [noteStackOverrides, setNoteStackOverrides] = useState<Map<string, { expanded: boolean; at: number | null }>>(new Map());
  
  // Sort order state: 'custom' (drag-and-drop), 'created' (by created date), or 'updated' (by updated date)
  // Created is the default: editing a note never moves it. An old saved "updated" turns into "created" once.
  const [sortOrder, setSortOrder] = useState<'custom' | 'created' | 'updated'>(() =>
    initialSort(getString('notesSortOrder')));
  const dropSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const sensors = useSensors(
    // 6 px before a drag starts, so a click on a card still opens it (the card body drags to stack or merge)
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  useEffect(() => {
    if (account) {
      loadNotes();
    }
    loadAccounts();
  }, [account?.id, refreshTrigger, sortOrder]);
  
  // Save sort order to localStorage when it changes
  useEffect(() => {
    setString('notesSortOrder', sortOrder);
  }, [sortOrder]);

  // Server-side order: the three sort modes are real API sorts, so every page continues the same list.
  const apiSort = sortOrder === 'custom' ? 'position' : sortOrder;
  const fetchPage = (skip: number, limit: number) =>
    getAccountNotesPage(account!.id, { sort: apiSort, skip, limit });

  const applyPage = (items: Note[], pageTotal: number | null, more: boolean) => {
    loadedCount.current = items.length;
    setNotes(items);
    setTotal(pageTotal);
    setHasMore(more);
  };

  const loadNotes = async () => {
    if (!account) return;
    const id = ++requestId.current;
    // Switching account starts at the first page; a refresh keeps as many notes as were already loaded.
    const sameAccount = loadedAccountId.current === account.id;
    const want = sameAccount ? reloadTarget(loadedCount.current) : NOTES_PAGE_SIZE;
    setLoading(true);
    try {
      const result = await fetchNotePages(fetchPage, { want, start: 0 });
      if (id !== requestId.current) return;
      loadedAccountId.current = account.id;
      applyPage(result.items, result.total, result.hasMore);
      await loadNoteLinks(result.items, true, id);
    } catch (error) {
      console.error('Failed to load notes:', error);
      if (id === requestId.current) setNoteLinks([]);
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  };

  const loadMore = async () => {
    if (!account || loadingMore || !hasMore) return;
    const id = requestId.current;
    setLoadingMore(true);
    try {
      const result = await fetchNotePages(fetchPage, { want: NOTES_PAGE_SIZE, existing: notes });
      if (id !== requestId.current) return;
      const added = result.items.slice(notes.length);
      applyPage(result.items, result.total, result.hasMore);
      await loadNoteLinks(added, false, id);
    } catch (error) {
      console.error('Failed to load more notes:', error);
    } finally {
      setLoadingMore(false);
    }
  };

  // Links of the notes just loaded; `replace` starts a fresh set, otherwise they are added.
  const loadNoteLinks = async (notesToLoad: Note[], replace: boolean, id: number) => {
    if (notesToLoad.length === 0) {
      if (replace) setNoteLinks([]);
      return;
    }

    const results = await Promise.allSettled(notesToLoad.map(note => getNoteLinks(note.id)));
    if (id !== requestId.current) return;
    const fresh = new Map<number, NoteLink>();

    results.forEach(result => {
      if (result.status !== 'fulfilled') return;
      result.value.forEach(link => fresh.set(link.id, link));
    });

    setNoteLinks(prev => {
      if (replace) return Array.from(fresh.values());
      const byId = new Map(prev.map(link => [link.id, link] as const));
      fresh.forEach((link, id) => byId.set(id, link));
      return Array.from(byId.values());
    });
  };

  const loadAccounts = async () => {
    try {
      const data = await getAccounts();
      setAccounts(data);
    } catch (error) {
      console.error('Failed to load accounts:', error);
    }
  };


  const handleDragEnd = async (event: any) => {
    const { active, over } = event;

    if (over && active.id !== over.id) {
      // Positions are written as list indexes, so the whole list must be loaded first: the loaded
      // notes are a prefix of the order, which keeps the indexes of the dragged notes valid.
      let current = notes;
      if (hasMore) {
        try {
          const all = await fetchNotePages(fetchPage, { want: Number.POSITIVE_INFINITY, existing: notes });
          current = all.items;
          applyPage(all.items, all.total, all.hasMore);
        } catch (error) {
          console.error('Failed to load all notes before reordering:', error);
          return;
        }
      }
      const oldIndex = current.findIndex((note) => note.id === active.id);
      const newIndex = current.findIndex((note) => note.id === over.id);
      if (oldIndex < 0 || newIndex < 0) return;

      const newNotes = arrayMove(current, oldIndex, newIndex);
      setNotes(newNotes);

      try {
        await Promise.all(
          newNotes.map((note, index) => updateNotePosition(note.id, index))
        );
        await loadNotes();
      } catch (error) {
        console.error('Failed to update note positions:', error);
        await loadNotes();
      }
    }
  };

  // Bring the selected note into view (e.g. after following a Related Notes link, when its stack just
  // opened). A note that is not loaded yet is scrolled to once it arrives, never on later page loads.
  useEffect(() => {
    if (selectedNoteId == null || scrolledFor.current === selectedNoteId) return;
    if (!notes.some(note => note.id === selectedNoteId)) return;
    scrolledFor.current = selectedNoteId;
    requestAnimationFrame(() => {
      document.querySelector('.note-card.is-selected')?.scrollIntoView({ block: 'nearest' });
    });
  }, [selectedNoteId, notes]);

  // A note opened by deep link, quick switcher or search may sit beyond the loaded pages: keep loading
  // until it shows up in the list. Notes of other accounts are never chased.
  useEffect(() => {
    if (!account || selectedNoteId == null || loading || loadingMore || !hasMore) return;
    if (notes.some(note => note.id === selectedNoteId)) return;
    let cancelled = false;
    (async () => {
      let owner = noteAccountCache.current.get(selectedNoteId);
      if (owner === undefined) {
        try {
          owner = (await getNote(selectedNoteId)).account_id;
        } catch {
          owner = null;
        }
        noteAccountCache.current.set(selectedNoteId, owner);
      }
      if (!cancelled && owner === account.id) await loadMore();
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNoteId, notes, hasMore, loading, loadingMore, account?.id]);

  const toggleNoteStack = (stackId: string, currentlyExpanded: boolean) => {
    setNoteStackOverrides(prev => new Map(prev).set(stackId, { expanded: !currentlyExpanded, at: selectedNoteId }));
  };

  if (!account) {
    return (
      <div data-notes-list className="w-[400px] bg-surface border-r border-apple-gray-200 flex items-center justify-center">
        <div className="text-center text-sm text-apple-gray-500 p-6">
          <p className="mb-2">No account selected</p>
          <p className="text-xs">Select an account from the sidebar to view its notes</p>
        </div>
      </div>
    );
  }

  const links = account.salesforce_opportunities ?? [];
  const team = account.assigned_persons ?? [];
  const sectionCounts = accountSectionCounts(account);
  const staleOpps = staleOpportunityCount(account, staleDays);
  const brand = getAccountBrand(account);
  const AccountIcon = brand.Icon;


  const bgColor = brand.bgColor || '#f1f5f9';
  const countBadgeColor = (() => {
    const color = brand.iconColor || brand.bgColor || '#3b82f6';
    const hex = color.startsWith('#') ? color : `#${color}`;
    if (hex.length !== 7) return color;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, 0.75)`;
  })();
  const shownTotal = displayTotal(notes.length, total);
  const remaining = remainingNotes(notes.length, total);
  const activeNotes = notes.filter(note => !note.is_archived);
  const archivedNotes = notes.filter(note => note.is_archived);
  // 'Related-note stacks' feature switch (Settings → Admin): off = plain flat list.
  // Stacks (notes you put under another one) everywhere; the Insights switch above also groups related notes.
  const relatedGroups = featureEnabled('related_note_stacks') && !bx;
  const toItems = (list: Note[]): NoteListItem[] => (relatedGroups ? buildGroupedNoteItems(list, noteLinks) : buildStackItems(list, noteLinks));
  const activeNoteItems = toItems(activeNotes);
  const archivedNoteItems = toItems(archivedNotes);
  // Drag onto another card works in the date orders (in Custom order dragging sorts) and not while selecting
  // Drop a card onto another to stack or merge: in every order (in Custom the grip still reorders), not while selecting.
  const canDropOnto = !selectMode;
  const noteTitle = (id: number) =>
    notes.find(n => n.id === id)?.title ??
    noteLinks.map(l => (l.source_note_id === id ? l.source_note_title : l.target_note_id === id ? l.target_note_title : '')).find(Boolean) ??
    `Note #${id}`;

  // Links change in place (optimistic), then the links of the notes involved are read again
  const refreshLinks = async (ids: number[]) => {
    const touched = notes.filter(n => ids.includes(n.id));
    const results = await Promise.allSettled(touched.map(n => getNoteLinks(n.id)));
    setNoteLinks(prev => {
      const byId = new Map(prev.filter(l => !(l.link_type === STACKED && (ids.includes(l.source_note_id) || ids.includes(l.target_note_id)))).map(l => [l.id, l] as const));
      results.forEach(r => { if (r.status === 'fulfilled') r.value.forEach(l => byId.set(l.id, l)); });
      return Array.from(byId.values());
    });
  };

  const placeInStack = async (note: Note, underId: number | null) => {
    if (underId === null) await unstackNote(note.id);
    else await stackNote(note.id, underId);
  };

  const doStack = async (dragged: Note, target: Note) => {
    setDropAsk(null);
    // show it at once: the dragged note leaves its old place and sits under the target
    setNoteLinks(prev => [
      ...prev.filter(l => !(l.link_type === STACKED && l.target_note_id === dragged.id)),
      { id: Number.MAX_SAFE_INTEGER - dragged.id, source_note_id: target.id, target_note_id: dragged.id, link_type: STACKED,
        created_at: new Date().toISOString(), source_note_title: target.title, target_note_title: dragged.title },
    ]);
    try {
      const result = await stackNote(dragged.id, target.id);
      // open the stack that now holds the note (a stack is named after its top note)
      const root = stackRoot(target.id, stackParents(noteLinks.filter(l => !(l.link_type === STACKED && l.target_note_id === dragged.id))));
      setOpenStacks(prev => {
        const next = new Set(prev).add(`stack-${root}`);
        setString('notesStacksOpen', JSON.stringify([...next]));
        return next;
      });
      await refreshLinks([dragged.id, target.id, ...(result.previous_under_note_id ? [result.previous_under_note_id] : [])]);
      showUndoToast({
        message: `Stacked "${dragged.title}" under "${target.title}".`,
        onUndo: async () => {
          await placeInStack(dragged, result.previous_under_note_id);
          await refreshLinks([dragged.id, target.id, ...(result.previous_under_note_id ? [result.previous_under_note_id] : [])]);
        },
      });
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      showToast(typeof detail === 'string' ? detail : 'The note could not be stacked.', 'error');
      await refreshLinks([dragged.id, target.id]);
    }
  };

  const takeOut = async (note: Note) => {
    const before = noteLinks.find(l => l.link_type === STACKED && l.target_note_id === note.id)?.source_note_id ?? null;
    setNoteLinks(prev => prev.filter(l => !(l.link_type === STACKED && l.target_note_id === note.id)));
    try {
      await unstackNote(note.id);
      await refreshLinks([note.id, ...(before ? [before] : [])]);
      showUndoToast({
        message: `Took "${note.title}" out of the stack.`,
        onUndo: async () => {
          await placeInStack(note, before);
          await refreshLinks([note.id, ...(before ? [before] : [])]);
        },
      });
    } catch {
      showToast('The note could not be taken out of the stack.', 'error');
      await refreshLinks([note.id]);
    }
  };

  const noteOfDrag = (id: unknown): Note | undefined => notes.find(n => `note-${n.id}` === String(id));
  const customCollision: CollisionDetection = (args) => {
    const stacking = typeof args.active.id === 'string';
    const droppableContainers = args.droppableContainers.filter(c => (typeof c.id === 'string') === stacking);
    return stacking ? pointerWithin({ ...args, droppableContainers }) : closestCenter({ ...args, droppableContainers });
  };
  const onDropStart = (event: DragStartEvent) => setDragId(noteOfDrag(event.active.id)?.id ?? null);
  const onDropEnd = (event: DragEndEvent) => {
    setDragId(null);
    const dragged = noteOfDrag(event.active.id);
    const target = event.over ? noteOfDrag(event.over.id) : undefined;
    if (dragged && target && dragged.id !== target.id) setDropAsk({ dragged, target });
  };

  // Selection works on ids (not on what is drawn), so rows that are scrolled out or not rendered stay selected.
  const shownOrder = () => activeNoteItems.flatMap(item => itemNotes(item).map(n => n.id));
  const togglePicked = (id: number, shift = false) =>
    setSelection(cur => sel.click(cur, id, shownOrder(), { shift }));
  const exitSelect = () => { setSelectMode(false); setSelection(sel.emptySelection); };
  const pickedNotes = notes.filter(n => pickedIds.includes(n.id));

  /** Run one bulk action on the selection: optimistic change of the list, one call, toast (with Undo when it can be undone). */
  const runBulk = async (opts: {
    action: Parameters<typeof bulkNotes>[1];
    params?: Parameters<typeof bulkNotes>[2];
    optimistic: (n: Note) => Note | null; // null = row leaves this list
    verb: string;
    undo?: { action: Parameters<typeof bulkNotes>[1]; params?: Parameters<typeof bulkNotes>[2] };
  }) => {
    const ids = pickedIds.slice(0, sel.BULK_MAX);
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    const before = notes;
    setNotes(cur => cur.flatMap(n => (ids.includes(n.id) ? (opts.optimistic(n) ? [opts.optimistic(n) as Note] : []) : [n])));
    try {
      const answer = await bulkNotes(ids, opts.action, opts.params);
      const okIds = answer.results.filter(r => r.status === 'ok').map(r => r.id);
      const message = sel.resultMessage('note', opts.verb, answer);
      if (opts.undo && okIds.length > 0) {
        showUndoToast({ message, onUndo: async () => { await bulkNotes(okIds, opts.undo!.action, opts.undo!.params); await loadNotes(); } });
      } else {
        showToast(message, answer.failed ? 'warning' : 'success');
      }
      // failed rows stay selected so they can be retried; the rest leaves the selection
      const failed = answer.results.filter(r => r.status === 'failed').map(r => r.id);
      if (failed.length === 0) exitSelect(); else setSelection({ ids: failed, anchor: null });
    } catch {
      setNotes(before);
      showToast('The bulk action failed. Nothing was changed.', 'error');
    } finally {
      setBulkBusy(false);
      await loadNotes();
    }
  };

  const renderCompactNote = (note: Note, draggable: boolean) => {
    const card = renderPlainCompactNote(note, draggable);
    if (!selectMode) return card;
    const picked = pickedIds.includes(note.id);
    return (
      <div
        key={note.id}
        className={`nm-pick${picked ? ' is-picked' : ''}`}
        role="checkbox"
        aria-checked={picked}
        aria-label={`Select ${note.title}`}
        tabIndex={0}
        onClick={e => togglePicked(note.id, e.shiftKey)}
        onKeyDown={e => { if (e.key === ' ' || e.key === 'Enter' || e.key === 'x') { e.preventDefault(); togglePicked(note.id, e.shiftKey); } }}
      >
        {card}
        <span className="nm-box">{picked && <Check className="w-3.5 h-3.5" strokeWidth={3} />}</span>
      </div>
    );
  };

  const renderPlainCompactNote = (note: Note, draggable: boolean) => (
    draggable ? (
      canDropOnto && !note.is_archived ? (
        <DragDropCard key={note.id} note={note}>
          <SortableNoteCard
            note={note}
            isSelected={note.id === selectedNoteId}
            onNoteSelect={onNoteSelect}
            accountBrandColor={bgColor}
            maskAccountNames={maskAccountNames}
            accounts={accounts}
          />
        </DragDropCard>
      ) : (
        <SortableNoteCard
          key={note.id}
          note={note}
          isSelected={note.id === selectedNoteId}
          onNoteSelect={onNoteSelect}
          accountBrandColor={bgColor}
          maskAccountNames={maskAccountNames}
          accounts={accounts}
        />
      )
    ) : canDropOnto && !note.is_archived ? (
      <DragDropCard key={note.id} note={note}>
        <CompactNoteCard
          note={note}
          isSelected={note.id === selectedNoteId}
          onClick={() => onNoteSelect(note)}
          accountBrandColor={bgColor}
          maskAccountNames={maskAccountNames}
          accounts={accounts}
        />
      </DragDropCard>
    ) : (
      <CompactNoteCard
        key={note.id}
        note={note}
        isSelected={note.id === selectedNoteId}
        onClick={() => onNoteSelect(note)}
        accountBrandColor={bgColor}
        maskAccountNames={maskAccountNames}
        accounts={accounts}
      />
    )
  );

  // stacks are shown by the frame, not as "related" lines
  const relationLinks = noteLinks.filter(l => l.link_type !== STACKED);
  const renderBubbleNote = (note: Note, draggable: boolean) => {
    const own = neighboursOf(note.id, relationLinks);
    const isAnchor = related?.anchor === note.id;
    const centre = isAnchor ? related!.trail[related!.trail.length - 1] : note.id;
    const titleOf = (id: number) =>
      notes.find(n => n.id === id)?.title ??
      noteLinks.map(l => (l.source_note_id === id ? l.source_note_title : l.target_note_id === id ? l.target_note_title : '')).find(Boolean) ??
      `Note #${id}`;
    return (
      <div key={note.id} className="bx-notewrap">
        {renderCompactNote(note, draggable)}
        <RelatedLine
          neighbours={own}
          open={isAnchor}
          onClick={() => setRelated(isAnchor ? null : { anchor: note.id, trail: [note.id] })}
        />
        {isAnchor && (
          <RelatedNotesPanel
            centreTitle={titleOf(centre)}
            neighbours={neighboursOf(centre, relationLinks)}
            canBack={related!.trail.length > 1}
            onBack={() => setRelated(r => (r && r.trail.length > 1 ? { ...r, trail: r.trail.slice(0, -1) } : r))}
            onPick={(id) => {
              const target = notes.find(n => n.id === id);
              if (target) onNoteSelect(target);
              setRelated(r => (r ? { ...r, trail: [...r.trail, id] } : r));
            }}
            onOpenLineage={() => setLineageFor(centre)}
            onClose={() => setRelated(null)}
          />
        )}
      </div>
    );
  };

  // Long lists: items far from the viewport become spacers (see WindowedItem). Items that hold the open
  // note or the dragged note always render, so selection, scroll-into-view and drag keep working.
  const windowIndex = new Map(activeNoteItems.map((item, i) => [item, i] as const));
  const windowOn = shouldVirtualize(activeNoteItems.length) && !selectMode && !reordering;
  const windowed = (item: NoteListItem, node: ReactNode) => {
    const forced = itemNotes(item).some(n => n.id === selectedNoteId || n.id === dragId);
    const key = item.type === 'single' ? item.note.id : item.type === 'group' ? `group-${item.id}` : item.id;
    return (
      <WindowedItem key={key} index={windowIndex.get(item) ?? 0} forced={forced} enabled={windowOn && windowIndex.has(item)}>
        {node}
      </WindowedItem>
    );
  };

  const renderNoteItem = (item: NoteListItem, draggable: boolean): ReactNode => windowed(item, renderNoteItemInner(item, draggable));

  const renderNoteItemInner = (item: NoteListItem, draggable: boolean) => {
    if (item.type === 'single') {
      return bx ? renderBubbleNote(item.note, draggable) : renderCompactNote(item.note, draggable);
    }
    if (item.type === 'stack') {
      const holdsSelected = item.entries.some(e => e.note.id === selectedNoteId);
      const open = openStacks.has(item.id) || (holdsSelected && closedSelectedStacks.get(item.id) !== selectedNoteId);
      return (
        <NoteStackFrame
          key={item.id}
          head={item.head}
          entries={item.entries}
          open={open}
          selected={item.head.id === selectedNoteId || holdsSelected}
          onToggle={() => {
            toggleStack(item.id, open);
            setClosedSelectedStacks(prev => {
              const next = new Map(prev);
              if (open) next.set(item.id, selectedNoteId); else next.delete(item.id);
              return next;
            });
          }}
          renderCard={note => (bx ? renderBubbleNote(note, draggable) : renderCompactNote(note, draggable))}
          titleOf={noteTitle}
          onTakeOut={note => void takeOut(note)}
        />
      );
    }

    const [primaryNote, ...relatedNotes] = item.notes;
    const selectedHiddenNote = relatedNotes.some(note => note.id === selectedNoteId);
    const override = noteStackOverrides.get(item.id);
    const overrideApplies = override !== undefined && !(selectedHiddenNote && override.at !== selectedNoteId);
    const expanded = overrideApplies ? override.expanded : selectedHiddenNote;
    const groupLinks = noteLinks.filter(link =>
      item.notes.some(note => note.id === link.source_note_id) &&
      item.notes.some(note => note.id === link.target_note_id)
    );

    return (
      <RelatedNoteStack
        key={`group-${item.id}`}
        notes={item.notes}
        selectedNoteId={selectedNoteId}
        expanded={expanded}
        onToggle={() => toggleNoteStack(item.id, expanded)}
        primary={renderCompactNote(primaryNote, draggable)}
        thread={buildThread(item.notes, groupLinks)}
        renderNote={note => renderCompactNote(note, draggable)}
        onSelectNote={onNoteSelect}
      />
    );
  };

  /** Select notes and Chat as one "more" button when the toolbar is too narrow for all controls. */
  const moreMenu = (
    <div className="relative flex-shrink-0">
      <button type="button" className={bx ? 'bx-ic' : 'nm-selbtn is-icon'} aria-haspopup="menu" aria-expanded={moreOpen} aria-label="More note actions" title="More: select notes, chat"
        onClick={() => setMoreOpen((o) => !o)}>
        <MoreHorizontal className="w-4 h-4" />
      </button>
      {moreOpen && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setMoreOpen(false)} />
          <div className="absolute right-0 top-full mt-1 z-20 min-w-[180px] rounded-lg border border-apple-gray-200 bg-surface shadow-lg py-1" role="menu">
            <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50"
              onClick={() => { setMoreOpen(false); if (selectMode) exitSelect(); else setSelectMode(true); }}>
              <CheckSquare className="w-4 h-4" /> {selectMode ? 'Stop selecting' : 'Select notes'}
            </button>
            <button type="button" role="menuitem" className="w-full flex items-center gap-2 px-3 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50"
              onClick={() => { setMoreOpen(false); onToggleAIChat(); }}>
              <MessageSquare className="w-4 h-4" /> Chat about this account
            </button>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div
      data-notes-list
      style={{ ['--acct' as string]: bgColor }}
      className="relative w-[400px] bg-surface border-r border-apple-gray-200 flex flex-col overflow-hidden"
    >
      {/* Account header: identity row with Team / Links on the right, then sort + actions */}
      <div className="px-3 pt-3 pb-2.5 border-b border-apple-gray-100 space-y-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenAccountPage?.()}
            title="Open the account page"
            aria-pressed={accountPageOpen}
            className={`group flex-1 min-w-0 flex items-center gap-2.5 rounded-lg -mx-1 px-1 py-0.5 text-left transition-colors ${
              accountPageOpen ? 'bg-apple-gray-100' : 'hover:bg-apple-gray-50'
            }`}
          >
            <div className="relative flex-shrink-0">
              <div className="p-1.5 rounded-lg" style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined }}>
                <AccountIcon className="w-5 h-5" style={{ color: brand.iconColor || brand.bgColor || undefined }} />
              </div>
              <div
                className="absolute -top-1 -right-1 text-[9px] font-bold rounded-full min-w-4 h-4 px-0.5 flex items-center justify-center text-white"
                style={{ backgroundColor: countBadgeColor }}
                title={`${shownTotal} notes`}
              >
                {shownTotal}
              </div>
            </div>
            <div className="flex-1 min-w-0">
              <h2
                className={`text-sm font-semibold text-apple-gray-900 group-hover:text-[var(--acct)] truncate ${
                  maskAccountNames ? 'blur-sm select-none' : ''
                }`}
              >
                {account.name}{account.is_personal && <><Lock className="personal-lock" aria-hidden="true" /><span className="sr-only">Personal account</span></>}
              </h2>
              {bx ? (
                <p className="text-[10px] text-apple-gray-500 mt-0.5 truncate">
                  {[
                    account.regional_zuordnung ? account.regional_zuordnung : null,
                    `${team.length} ${team.length === 1 ? 'person' : 'people'}`,
                    `${sectionCounts.opportunities} ${sectionCounts.opportunities === 1 ? 'opportunity' : 'opportunities'}`,
                    `${sectionCounts.links} ${sectionCounts.links === 1 ? 'link' : 'links'}`,
                  ].filter(Boolean).join(' · ')}
                </p>
              ) : account.regional_zuordnung && (
                <p className="text-[10px] text-apple-gray-500 mt-0.5 truncate">
                  {account.regional_zuordnung}
                </p>
              )}
            </div>
          </button>

          {bx && staleOpps > 0 && (
            <span className="bx-stalechip" title={`${staleOpps} open ${staleOpps === 1 ? 'opportunity was' : 'opportunities were'} not checked in ${staleDays}+ days`}>
              <Target className="w-3 h-3" />{staleOpps}
            </span>
          )}

          {!bx && (
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <button
              type="button"
              onClick={() => onOpenAccountPage?.('team')}
              title={`Team (${team.length}) — open on the account page`}
              className="inline-flex items-center gap-1.5 h-8 pl-1.5 pr-2.5 rounded-lg border border-apple-gray-200 bg-surface text-xs font-semibold text-apple-gray-700 hover:border-[var(--acct)] hover:text-[var(--acct)] transition-colors"
            >
              {team.length > 0 ? (
                <AvatarStack names={team.map((person) => person.name)} size="xs" />
              ) : (
                <Users className="w-3.5 h-3.5 ml-1" />
              )}
              {team.length}
            </button>
            <button
              type="button"
              onClick={() => onOpenAccountPage?.('links')}
              title={`Links & opportunities (${links.length}) — open on the account page`}
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border border-apple-gray-200 bg-surface text-xs font-semibold text-apple-gray-700 hover:border-[var(--acct)] hover:text-[var(--acct)] transition-colors"
            >
              <Link2 className="w-3.5 h-3.5" />
              {links.length}
            </button>
          </div>
          )}
        </div>

        {/* Sort on the left, chat and new note on the right */}
        {bx ? (
          <div className="bx-toolrow" ref={toolRef}>
            <div className="bx-sortwrap">
              <button type="button" className="bx-sortbtn" aria-haspopup="menu" aria-expanded={sortMenuOpen}
                title={`Sort: ${SORT_OPTIONS.find(o => o.key === sortOrder)?.label} (custom, created, updated)`} aria-label={`Sort: ${SORT_OPTIONS.find(o => o.key === sortOrder)?.label}`} onClick={() => setSortMenuOpen(o => !o)}>
                <ArrowDownUp className="w-[15px] h-[15px]" />
              </button>
              {sortMenuOpen && (
                <>
                  <div role="presentation" className="fixed inset-0 z-10" onClick={() => setSortMenuOpen(false)} />
                  <div className="bx-sortmenu" role="menu">
                    {SORT_OPTIONS.map(({ key, label, hint }) => (
                      <button key={key} type="button" role="menuitemradio" aria-checked={sortOrder === key} title={hint}
                        className={sortOrder === key ? 'on' : ''}
                        onClick={() => { setSortOrder(key); setSortMenuOpen(false); }}>
                        {label}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
            {onOpenAccountSection && (
            <div className="bx-acctseg" role="toolbar" aria-label="Show part of this account next to the note">
              {ACCOUNT_SECTIONS.map(({ key, label }) => {
                const Icon = SECTION_ICON[key];
                const n = sectionCounts[key];
                const stale = key === 'opportunities' ? staleOpps : 0;
                const on = accountSection === key;
                return (
                  <button key={key} type="button" aria-pressed={on} className={on ? 'is-on' : ''}
                    title={`Show ${label.toLowerCase()}${n !== null ? ` (${n})` : ''}${stale ? `, ${stale} not checked in ${staleDays}+ days` : ''}${on ? ': click to close' : ''}`}
                    aria-label={`${label}${n !== null ? `, ${n}` : ''}${stale ? `, ${stale} not checked recently` : ''}`}
                    onClick={() => onOpenAccountSection(key)}>
                    <Icon className="w-[15px] h-[15px]" />
                    {stale > 0 ? <i className="is-warn">{stale}</i> : n !== null && n > 0 && <i>{n > 99 ? '99+' : n}</i>}
                  </button>
                );
              })}
            </div>
          )}

            {!onOpenAccountSection && (
              <>
                <button type="button" className="bx-ic" title={`Team (${team.length}) — open on the account page`} onClick={() => onOpenAccountPage?.('team')}><Users className="w-[17px] h-[17px]" /></button>
                <button type="button" className="bx-ic" title={`Links & opportunities (${links.length}) — open on the account page`} onClick={() => onOpenAccountPage?.('links')}><Link2 className="w-[17px] h-[17px]" /></button>
              </>
            )}
            <span className="flex-1" />
            {toolbarNarrow ? moreMenu : (
              <>
            <button type="button" className="nm-selbtn is-icon" aria-pressed={selectMode} aria-label="Select notes" onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
              title="Select notes: Shift-click for a range, x toggles, Esc clears"><CheckSquare className="w-[15px] h-[15px]" /></button>
            <button type="button" className="bx-ic" onClick={onToggleAIChat} title="Ask the AI about this account's notes"><MessageSquare className="w-[17px] h-[17px]" /></button>
              </>
            )}
            <button type="button" className="bx-new" onClick={onNewNote} title="New note"><Plus className="w-4 h-4" />New</button>
          </div>
        ) : (
        <div className="flex items-center gap-2 min-w-0" ref={toolRef}>
          <div role="group" aria-label="Sort notes" className="inline-flex items-center h-8 rounded-lg bg-apple-gray-100 p-0.5">
            {SORT_OPTIONS.map(({ key, label, hint, Icon }) => (
              <button
                key={key}
                onClick={() => setSortOrder(key)}
                aria-pressed={sortOrder === key}
                title={hint}
                className={`inline-flex items-center gap-1 h-full px-2 rounded-md text-xs font-medium transition-colors ${
                  sortOrder === key
                    ? 'bg-surface text-apple-gray-900 shadow-sm'
                    : 'text-apple-gray-500 hover:text-apple-gray-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {sortOrder === key && label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-1.5 flex-shrink-0">
            {toolbarNarrow ? moreMenu : (
              <>
                <button type="button" className="nm-selbtn is-icon" aria-pressed={selectMode} aria-label="Select notes" onClick={() => (selectMode ? exitSelect() : setSelectMode(true))}
                  title="Select notes: Shift-click for a range, x toggles, Esc clears"><CheckSquare className="w-3.5 h-3.5" /></button>
                <button
                  onClick={onToggleAIChat}
                  title="Ask the AI about this account's notes"
                  aria-label="Chat about this account's notes"
                  className="inline-flex items-center justify-center h-8 w-8 rounded-lg border border-apple-gray-200 bg-surface text-apple-gray-800 shadow-sm hover:border-[var(--acct)] hover:text-[var(--acct)] hover:shadow transition-all active:scale-[0.97]"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                </button>
              </>
            )}
            <button
              onClick={onNewNote}
              title="New note"
              className="inline-flex items-center gap-1.5 h-8 pl-1.5 pr-3 rounded-lg bg-primary text-white text-[13px] font-semibold shadow-sm hover:bg-primary-hover hover:shadow transition-all active:scale-[0.97]"
            >
              <span className="w-5 h-5 rounded-md bg-white/20 flex items-center justify-center">
                <Plus className="w-3.5 h-3.5" />
              </span>
              New
            </button>
          </div>
        </div>
        )}
        {account && (
          <SinceLastVisitCard
            accountId={account.id}
            bubble={bx}
            onOpenNote={noteId => { getNote(noteId).then(onNoteSelect).catch(() => undefined); }}
            onOpenSection={section => (onOpenAccountSection ? onOpenAccountSection(section) : onOpenAccountPage?.(section === 'opportunities' ? 'links' : 'activities'))}
          />
        )}
        {personalSources && onOpenAccountPage && (
          <button
            type="button"
            onClick={() => onOpenAccountPage('overview')}
            title="What's going on, Ask about the account and playbooks"
            className="w-full flex items-center gap-2 h-9 px-3 rounded-lg bg-primary text-white text-[13px] font-semibold shadow-sm hover:bg-primary-hover hover:shadow transition-all active:scale-[0.99] group"
          >
            <Sparkles className="w-4 h-4" />
            {bx ? (
              <span className="bx-intel"><b>Account intelligence</b><small>What's going on · Ask · Playbooks</small></span>
            ) : 'Open account intelligence'}
            {bx ? <ChevronRight className="w-4 h-4 ml-auto" /> : <span className="ml-auto text-xs font-medium opacity-80 group-hover:opacity-100">Ask · Playbooks →</span>}
          </button>
        )}
      </div>

      {/* Notes List (j / k / Enter / e work while it has the focus) */}
      <WindowRootContext.Provider value={listRef}>
      <div ref={listRef} tabIndex={-1} data-hotkey-list aria-label="Notes" className="flex-1 overflow-y-auto p-3 space-y-2 outline-none">
        {loading ? (
          <AiBubbles variant="field" label="Loading notes…" />
        ) : notes.length === 0 ? (
          <div className="text-center text-sm text-apple-gray-500 py-8">
            <p className="mb-2">No notes yet</p>
            <button
              onClick={onNewNote}
              className="text-apple-blue-600 hover:text-apple-blue-700 underline"
            >
              Create your first note
            </button>
          </div>
        ) : (() => {
          return (
            <>
              {/* Active Notes */}
              {sortOrder !== 'custom' ? (
                // Date sort mode (created or updated): drag a card onto another one to stack or merge.
                // Outlook-style date separators; each can be folded, the one holding the open note stays open
                <DndContext sensors={dropSensors} collisionDetection={pointerWithin} onDragStart={onDropStart} onDragEnd={onDropEnd} onDragCancel={() => setDragId(null)}>
                  {groupByDate(activeNoteItems, item => {
                    const n = itemLead(item);
                    return sortOrder === 'created' ? n.created_at : n.updated_at;
                  }).map(section => {
                    const holdsSelected = section.items.some(item => itemNotes(item).some(n => n.id === selectedNoteId));
                    // A fold always works; a group folded before the open note moved into it opens again
                    const folded = collapsedDates.has(section.key) && (!holdsSelected || foldedWith.current.get(section.key) === selectedNoteId);
                    const count = section.items.reduce((c, item) => c + itemNotes(item).length, 0);
                    return (
                      <div key={section.key} className="nl-dategroup">
                        <button type="button" className="nl-datehead" aria-expanded={!folded} onClick={() => toggleDateGroup(section.key)}
                          title={folded ? 'Show these notes' : 'Fold these notes'}>
                          {folded ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          <span>{section.label}</span>
                          {folded && <b>{count}</b>}
                          <i aria-hidden="true" />
                        </button>
                        {!folded && section.items.map(item => renderNoteItem(item, false))}
                      </div>
                    );
                  })}
                  <DragOverlay dropAnimation={null}>
                    {dragId !== null && (
                      <div className="ndrag-ghost"><Layers aria-hidden="true" /><span>{noteTitle(dragId)}</span></div>
                    )}
                  </DragOverlay>
                </DndContext>
              ) : (
                // Custom sort mode: enable drag-and-drop
                // Custom order: the grip reorders (sortable ids are note ids), the card body drags onto another
                // card to stack or merge (ids "note-<id>"); each kind of drag only sees its own targets.
                <DndContext
                  sensors={sensors}
                  collisionDetection={customCollision}
                  onDragStart={(e) => { if (typeof e.active.id === 'string') onDropStart(e); else setReordering(true); }}
                  onDragEnd={(e) => { setReordering(false); if (typeof e.active.id === 'string') onDropEnd(e); else void handleDragEnd(e); }}
                  onDragCancel={() => { setDragId(null); setReordering(false); }}
                >
                  <SortableContext items={activeNotes.map((note) => note.id)} strategy={verticalListSortingStrategy}>
                    {activeNoteItems.map(item => renderNoteItem(item, true))}
                  </SortableContext>
                  <DragOverlay dropAnimation={null}>
                    {dragId !== null && (
                      <div className="ndrag-ghost"><Layers aria-hidden="true" /><span>{noteTitle(dragId)}</span></div>
                    )}
                  </DragOverlay>
                </DndContext>
              )}
              
              {/* The API sends 50 notes at a time: say so and let the user load the rest */}
              {hasMore && (
                <div className="pt-1 text-center" data-testid="notes-load-more">
                  <p className="text-[11px] text-apple-gray-500 mb-1.5">
                    Showing {notes.length} of {shownTotal} notes
                  </p>
                  <button
                    type="button"
                    onClick={loadMore}
                    disabled={loadingMore}
                    className="inline-flex items-center h-8 px-3 rounded-lg border border-apple-gray-200 bg-surface text-xs font-medium text-apple-gray-800 hover:border-[var(--acct)] hover:text-[var(--acct)] disabled:opacity-50 transition-colors"
                  >
                    {loadingMore ? <><AiBubbles variant="dots" label="Loading more notes" />&nbsp;Loading</> : loadMoreLabel(remaining)}
                  </button>
                </div>
              )}

              {!hasMore && notes.length > 20 && (
                <p className="pt-1 text-center text-[11px] text-apple-gray-500" data-testid="notes-all-loaded">All {notes.length} notes loaded</p>
              )}

              {/* Archived Notes Section */}
              {archivedNotes.length > 0 && (
                <div className="pt-2">
                  <div className="bg-apple-gray-50 rounded-lg border border-apple-gray-200">
                    <button
                      onClick={() => setShowArchived(!showArchived)}
                      className="w-full px-2.5 py-1.5 flex items-center justify-between hover:bg-apple-gray-100 transition-colors rounded-lg"
                    >
                      <div className="flex items-center gap-1.5">
                        {showArchived ? (
                          <ChevronDown className="w-3 h-3 text-apple-gray-500" />
                        ) : (
                          <ChevronRight className="w-3 h-3 text-apple-gray-500" />
                        )}
                        <Archive className="w-3 h-3 text-apple-gray-500" />
                        <span className="text-[10px] font-medium text-apple-gray-700">Archived</span>
                      </div>
                      <span className="text-[10px] text-apple-gray-500 font-medium" title={hasMore ? 'Archived notes among the notes loaded so far' : undefined}>
                        {archivedNotes.length}{hasMore ? '+' : ''}
                      </span>
                    </button>
                    {showArchived && (
                      <div className="px-2.5 pb-2 pt-1 space-y-2">
                        {archivedNoteItems.map(item => (
                          <div key={item.type === 'single' ? item.note.id : item.id} className="opacity-60">
                            {renderNoteItem(item, false)}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          );
        })()}
      </div>
      </WindowRootContext.Provider>

      {selectMode && pickedNotes.length > 0 && (
        <BulkActionBar
          kind="notes"
          count={pickedNotes.length}
          allInView={sel.allInViewSelected(selection, shownOrder())}
          busy={bulkBusy}
          persons={allPersons}
          accounts={accounts.filter(a => a.id !== account?.id)}
          tagOptions={tagChoices.map(t => t.tag)}
          onToggleAll={() => setSelection(cur => sel.toggleAllInView(cur, shownOrder()))}
          onClear={exitSelect}
          onArchive={() => void runBulk({ action: 'archive', optimistic: n => ({ ...n, is_archived: true }), verb: 'Archived', undo: { action: 'unarchive' } })}
          onUnarchive={pickedNotes.some(n => n.is_archived) ? () => void runBulk({ action: 'unarchive', optimistic: n => ({ ...n, is_archived: false }), verb: 'Restored' }) : undefined}
          onTag={(tag, remove) => void runBulk({
            action: remove ? 'remove_tag' : 'add_tag', params: { tag }, verb: remove ? 'Untagged' : 'Tagged',
            optimistic: n => ({ ...n, tags: remove ? (n.tags ?? []).filter(t => t !== tag) : Array.from(new Set([...(n.tags ?? []), tag])) }),
          })}
          onAssign={(personId, remove) => void runBulk({
            action: remove ? 'unassign_person' : 'assign_person', params: { person_id: personId }, verb: remove ? 'Unassigned' : 'Assigned',
            optimistic: n => n,
          })}
          onMove={accountId => void runBulk({ action: 'move', params: { account_id: accountId }, verb: 'Moved', optimistic: () => null, undo: { action: 'move', params: { account_id: account?.id } } })}
          extra={(
            <>
              <button type="button" className="alc-btn alc-btn-pri" disabled={!canMerge(pickedNotes.length) || bulkBusy} onClick={() => setMergeOpen(true)}
                title={canMerge(pickedNotes.length) ? 'Merge the selected notes into one' : 'Select between 2 and 20 notes'}>
                <GitMerge className="w-4 h-4" /><span className="bulk-lbl">Merge</span>
              </button>
              {pickedIds.length === 2 && (() => {
                // keyboard way to stack: the second note you picked goes under the first one
                const [first, second] = pickedIds.map(id => notes.find(n => n.id === id)!);
                const blocked = !first || !second || wouldLoop(second.id, first.id, noteLinks);
                return (
                  <button type="button" className="alc-btn" disabled={bulkBusy || blocked}
                    onClick={() => { exitSelect(); void doStack(second, first); }}
                    title={blocked ? 'That would put a note under its own stack' : `Stack "${second?.title}" under "${first?.title}" (the second note you picked goes under the first)`}>
                    <Layers className="w-4 h-4" /><span className="bulk-lbl">Stack</span>
                  </button>
                );
              })()}
            </>
          )}
        />
      )}

      {mergeOpen && pickedNotes.length > 0 && (
        <NoteMergeSheet
          notes={pickedNotes}
          onClose={() => setMergeOpen(false)}
          onMerged={async result => {
            setMergeOpen(false);
            exitSelect();
            onNoteSelect(result.note);
            await loadNotes();
          }}
        />
      )}

      {dropAsk && (
        <StackOrMergeDialog
          dragged={dropAsk.dragged}
          target={dropAsk.target}
          stackBlocked={wouldLoop(dropAsk.dragged.id, dropAsk.target.id, noteLinks)
            ? `"${dropAsk.target.title}" is already under "${dropAsk.dragged.title}", so it cannot go there.` : null}
          onStack={() => void doStack(dropAsk.dragged, dropAsk.target)}
          onMerge={() => { setDragMerge([dropAsk.target, dropAsk.dragged]); setDropAsk(null); }}
          onCancel={() => setDropAsk(null)}
        />
      )}

      {dragMerge && (
        <NoteMergeSheet
          notes={dragMerge}
          onClose={() => setDragMerge(null)}
          onMerged={async result => {
            setDragMerge(null);
            onNoteSelect(result.note);
            await loadNotes();
          }}
        />
      )}

      {lineageFor !== null && (
        <LineageModal
          noteId={lineageFor}
          onClose={() => setLineageFor(null)}
          onNavigateToNote={(id) => {
            const target = notes.find(n => n.id === id);
            if (target) onNoteSelect(target);
            setLineageFor(null);
          }}
        />
      )}
    </div>
  );
}

export default NotesListPanel;
