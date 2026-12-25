import { pastelAvatar, isDarkMode } from '../../../utils/bubbleAvatar';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useCancelableRequest } from '../../../hooks/useCancelableRequest';
import { isAiStopped } from '../../../utils/ai/aiStop';
import AiStopButton from '../../common/AiStopButton';
import { Link, useNavigate } from 'react-router-dom';
import { topicFor, useWikiTopics } from '../../personal-sources/wikiTopics';
import { wikiHref } from '../../personal-sources/shared';
import type { WikiTopic } from '../../../services/api/personal-sources.api';
import ReactMarkdown from 'react-markdown';
import MdLink from '../../common/MdLink';
import remarkGfm from 'remark-gfm';
import {
  ListChecks, Users, Contact, Tag, Hash, Image as ImageIcon, Sparkles, Calendar, Check,
  Plus, X, Link2, ArrowRight, ArrowLeft, CornerLeftUp, Link as LinkIcon, Download,
  FileText, FileSpreadsheet, File as FileIcon, Trash2,
  Building2,
  ListPlus, LayoutList,
  Mic, Maximize2, Minimize2, ExternalLink, ChevronDown, Handshake, BookOpen, EyeOff,
} from 'lucide-react';
import { getLinkIconInfo } from '../../../utils/ui';
import { getActionItems, createActionItem, updateActionItem } from '../../../services/api/action-items.api';
import { getNoteImages, getImageUrl, getDownloadUrl, getFileText, uploadFile, deleteImage, type NoteImage } from '../../../services/api/images.api';
import { createPerson, getAccountPersons, updatePersonAccounts } from '../../../services/api/persons.api';
import { getCustomers, createCustomer, updateCustomerAccounts } from '../../../services/api/customers.api';
import { getAccounts } from '../../../services/api/accounts.api';
import { getRoles } from '../../../services/api/roles.api';
import { getProductHighlights, type ProductHighlight } from '../../../services/api/product-highlights.api';
import { getNoteLinks, createNoteLink, deleteNoteLink, type NoteLink } from '../../../services/api/note-links.api';
import { useAgentDataChanged } from '../../../utils/agent/dataChanged';
import { getOpportunities, createOpportunity, updateOpportunity, type Opportunity } from '../../../services/api/opportunities.api';
import { getAllAccountNotes, getNote, updateNote } from '../../../services/api/notes.api';
import AiModelPill from '../../common/AiModelPill';
import { summarizeNoteStream } from '../../../services/api/ai-operations.api';
import { useFeatureFlags } from '../../../hooks/useFeatureFlags';
import PromptSelector from '../../common/PromptSelector';
import AiBubbles from '../../common/AiBubbles';
import { showToast } from '../../common/Toast';
import { getErrorMessage } from '../../../utils/errorHandler';
import AiInlineError from '../../common/AiInlineError';
import { useAiStatus } from '../../../hooks/useAiStatus';
import { refreshAiActivity } from '../../../hooks/useAiActivity';
import { describeAiError, type AiErrorInfo } from '../../../utils/health/aiStatus';
import { SummaryContext, AttachmentAiDot } from '../../notes/AttachmentAiInfo';
import type { ContextAttachment } from '../../../services/api/ai-operations.api';
import type { Note, ActionItem, ActionItemStatus, Person, Customer, Account, Role } from '../../../types';
import ModalDialog from '../../common/ModalDialog';
import ContactDetailsModal, { type ContactEntity } from '../../notes/ContactDetailsModal';
import ExistingLinksModal from '../../notes/ExistingLinksModal';
import RelatedSuggestions from '../../notes/RelatedSuggestions';
import { useDialogClose, useEscapeClose } from '../../../hooks/useDialogClose';
import UnsavedChangesDialog from '../../common/UnsavedChangesDialog';
import BubblePicker from './BubblePicker';
import PromisesNudge, { FIND_PROMISES_EVENT } from '../../notes/PromisesNudge';
import BxSelect from '../../common/BxSelect';
import type { AccountSection } from '../../../utils/account/accountPanel';
import { NOTE_TILES, getClosedTiles, saveClosedTiles, setTileHidden, useHiddenNoteTiles, type SideTileKey } from '../../../utils/notes/noteTiles';
import { showUndoToast } from '../../common/UndoToast';

const BENTO_FILE_ACCEPT = '.pdf,.docx,.pptx,.xlsx,.txt,.csv,.md,.html,.htm,.json,.vtt,.srt,image/*';

const shouldAutoVectorize = (file: File): boolean => {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return ['md', 'html', 'htm', 'txt', 'csv', 'vtt', 'srt', 'json'].includes(ext);
};

const LINK_TYPE_OPTIONS = ['related', 'follows', 'blocks', 'references', 'duplicate'];
/** Links that make a thread (the notes list groups by these); the others are plain "related" links. */
const THREAD_TYPES = new Set(['follows', 'blocks', 'duplicate']);
const LINK_TYPE_CLS: Record<string, string> = {
  related: 'lt-related', follows: 'lt-follows', blocks: 'lt-blocks', references: 'lt-ref', duplicate: 'lt-dup',
};

/**
 * BubbleContextTiles: the note on the left and its context as one column of
 * coloured tiles on the right (AI summary, action items, related notes, team,
 * customers, links, tags + keywords, attachments). Every tile has an inline
 * "+ Add" / remove and can be collapsed on its
 * own; the whole column collapses to an icon strip. Class names keep the
 * `bento-` prefix because the attachment preview is shared with other views.
 */

const STATUS_META: Record<ActionItemStatus, { label: string; cls: string }> = {
  open: { label: 'Open', cls: 'st-open' },
  in_progress: { label: 'In progress', cls: 'st-prog' },
  completed: { label: 'Done', cls: 'st-done' },
  cancelled: { label: 'Cancelled', cls: 'st-cancel' },
};

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('');

const fmtDate = (d?: string) => {
  if (!d) return '';
  const dt = new Date(d);
  return isNaN(dt.getTime()) ? d : dt.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
};

const isOverdue = (due?: string, status?: ActionItemStatus) => {
  if (!due || status === 'completed' || status === 'cancelled') return false;
  const d = new Date(due); const t = new Date(); t.setHours(0, 0, 0, 0);
  return d < t;
};

const fileIconFor = (mime?: string) => {
  const m = (mime || '').toLowerCase();
  if (m.includes('sheet') || m.includes('excel') || m.includes('csv')) return FileSpreadsheet;
  if (m.includes('pdf') || m.includes('word') || m.startsWith('text/')) return FileText;
  return FileIcon;
};

interface Props {
  note: Note;
  accountId: number;
  onNavigateToActivity?: (activityId: number) => void;
  onNoteUpdate?: (note: Note) => void;
  /** Open an opportunity in the workspace (in place of the note). Without it the opportunity page route is used. */
  onOpenOpportunity?: (id: number) => void;
  /** The note hero card, rendered by the layout and slotted below the top strip. */
  notePanel?: ReactNode;
  /** Called whenever sideCollapsed or summary changes so the parent can pass
   *  inlineSummary to NoteContentPanel when the side panel is collapsed. */
  onSideChange?: (collapsed: boolean, summary: string | null) => void;
  /** Side panel collapsed to the thin bar (owned by the layout; its arrow sits in the breadcrumb row). */
  sideCollapsed: boolean;
  onSideCollapsedChange: (collapsed: boolean) => void;
  /** The account panel (BubbleAccountPanel), shown in place of the tiles while a section is open. */
  sidePanel?: ReactNode;
  /** Opens one account section in the panel; the tile headers offer it as "show all for the account". */
  onOpenAccountSection?: (section: AccountSection, focusActivityId?: number) => void;
}

/** The text of a tag or keyword chip; with a wiki page for it, a link that opens the page. */
function WikiChipLabel({ name, topic }: { name: string; topic?: WikiTopic }) {
  if (!topic) return <>{name}</>;
  return (
    <Link to={wikiHref(topic.slug)} className="bento-tag-wiki" title={`Open the wiki page "${topic.title}"`}>
      <BookOpen className="w-3 h-3" aria-hidden="true" />{name}
    </Link>
  );
}

export default function BubbleContextTiles({ note, accountId, onNavigateToActivity, onNoteUpdate, onOpenOpportunity, notePanel, onSideChange, sideCollapsed, onSideCollapsedChange, sidePanel, onOpenAccountSection }: Props) {
  const navigate = useNavigate();
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [images, setImages] = useState<NoteImage[]>([]);
  const [highlights, setHighlights] = useState<ProductHighlight[]>([]);
  const [links, setLinks] = useState<NoteLink[]>([]);
  const [summary, setSummary] = useState<string | null>(null);
  const [summarizing, setSummarizing] = useState(false);
  const [aiError, setAiError] = useState<AiErrorInfo | null>(null);
  const aiStatus = useAiStatus();
  // AI summary size, three steps: 0 = in the column, 1 = taller in the column, 2 = floating panel (never full screen)
  const [summarySize, setSummarySize] = useState<0 | 1 | 2>(0);
  const summaryExpanded = summarySize === 2;
  const setSummaryExpanded = (v: boolean) => setSummarySize(v ? 2 : 0);
  const [drafting, setDrafting] = useState(false); // AI activity draft running (owned by NoteContentPanel)
  const summaryRequest = useCancelableRequest();
  const summaryBefore = useRef<{ summary: string; context: ContextAttachment[] } | null>(null); // put back after a stop
  const [summaryContext, setSummaryContext] = useState<ContextAttachment[]>([]);
  const [revealed, setRevealed] = useState(false);
  const featureEnabled = useFeatureFlags();
  const [busy, setBusy] = useState(false);

  // Collapsed side tiles (Team, Customers, Tags, Keywords, Attachments, AI Summary), remembered across reloads
  const [closedTiles, setClosedTiles] = useState<Set<SideTileKey>>(getClosedTiles);
  const toggleTile = (k: SideTileKey) => setClosedTiles(prev => {
    const next = new Set(prev);
    if (next.has(k)) next.delete(k); else next.add(k);
    saveClosedTiles(next);
    return next;
  });
  // Tiles the user hid ("Hide this tile" here, or Settings → Appearance); the others close the gap
  const hiddenTiles = useHiddenNoteTiles();
  const shown = (k: SideTileKey) => !hiddenTiles.has(k);
  const hideTile = (k: SideTileKey) => {
    const label = NOTE_TILES.find(t => t.key === k)?.label ?? 'Tile';
    if (k === 'ai') setSummarySize(0);
    setTileHidden(k, true);
    showUndoToast({ message: `${label} hidden on every note. Show it again in Settings, Appearance.`, onUndo: () => { setTileHidden(k, false); } });
  };
  const isClosed = (k: SideTileKey) => closedTiles.has(k) && !(k === 'ai' && summaryExpanded);
  const closedCls = (k: SideTileKey) => (isClosed(k) ? ' is-closed' : '');

  // The account panel edits account-level data: when it closes, reload what these tiles show
  const hadPanel = useRef(false);
  useEffect(() => {
    if (sidePanel) { hadPanel.current = true; return; }
    if (!hadPanel.current) return;
    hadPanel.current = false;
    loadActionItems(); loadImages(); loadExtOpps(); reloadNote();
  }, [!!sidePanel]); // eslint-disable-line react-hooks/exhaustive-deps

  // NoteContentPanel runs the activity draft and reports when it starts and stops
  useEffect(() => {
    setDrafting(false);
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.noteId === note.id) setDrafting(!!d.drafting);
    };
    window.addEventListener('note-draft-activity-state', on);
    return () => window.removeEventListener('note-draft-activity-state', on);
  }, [note.id]);

  // Esc closes the enlarged AI Summary overlay
  useEffect(() => {
    if (!summaryExpanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setSummaryExpanded(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [summaryExpanded]); // eslint-disable-line react-hooks/exhaustive-deps

  // Notify parent when collapsed state or summary changes
  useEffect(() => {
    onSideChange?.(sideCollapsed, hiddenTiles.has('ai') ? null : summary);
  }, [sideCollapsed, summary, hiddenTiles]);

  // Links (related notes) add
  const [addingLink, setAddingLink] = useState(false);
  const [linkSeg, setLinkSeg] = useState<'all' | 'thread' | 'related'>('all');
  const [pickTarget, setPickTarget] = useState<number | ''>('');
  const [pickType, setPickType] = useState('related');
  const [accountNotes, setAccountNotes] = useState<Note[]>([]);
  // External links (Salesforce opportunities + Mural / other URLs) on this note
  const [extOpps, setExtOpps] = useState<Opportunity[]>([]);
  const [addingExtLink, setAddingExtLink] = useState(false);
  const [pickingExtLink, setPickingExtLink] = useState(false);
  const [contactDetails, setContactDetails] = useState<ContactEntity | null>(null);
  const [newLinkTitle, setNewLinkTitle] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');

  // Action Items add
  const [addingAI, setAddingAI] = useState(false);
  const [newAITitle, setNewAITitle] = useState('');
  const [linkAIId, setLinkAIId] = useState<number | ''>('');
  const [accountActionItems, setAccountActionItems] = useState<ActionItem[]>([]);
  // Team add
  const [addingTeam, setAddingTeam] = useState(false);
  const [accountPersons, setAccountPersons] = useState<Person[]>([]);
  const [accountPersonIds, setAccountPersonIds] = useState<Set<number>>(new Set());
  const [teamQuery, setTeamQuery] = useState('');
  const [showNewPerson, setShowNewPerson] = useState(false);
  const [np, setNp] = useState({ name: '', roleId: '' });
  const [npAccountIds, setNpAccountIds] = useState<number[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [npBusy, setNpBusy] = useState(false);
  // Customer add
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [accountCustomers, setAccountCustomers] = useState<Customer[]>([]);
  const [accountCustomerIds, setAccountCustomerIds] = useState<Set<number>>(new Set());
  const [customerQuery, setCustomerQuery] = useState('');
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [nc, setNc] = useState({ name: '', title: '', email: '', phone: '', address: '' });
  const [ncAccountIds, setNcAccountIds] = useState<number[]>([]);
  const [allAccounts, setAllAccounts] = useState<Account[]>([]);
  const [ncBusy, setNcBusy] = useState(false);
  // Quick-add popups: Esc and backdrop ask before throwing away typed input (#156).
  const personClose = useDialogClose({ dirty: np.name.trim() !== '', onClose: () => setShowNewPerson(false), active: showNewPerson });
  const customerClose = useDialogClose({
    dirty: Object.values(nc).some((v) => String(v).trim() !== ''),
    onClose: () => setShowNewCustomer(false),
    active: showNewCustomer,
  });
  // Tags add
  const [addingTag, setAddingTag] = useState(false);
  const [newTag, setNewTag] = useState('');
  // Attachments
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [pendingAttachDelete, setPendingAttachDelete] = useState<{ id: string; name: string } | null>(null);
  // In-app attachment preview (pdf / text / markdown); images go through lightbox
  const [preview, setPreview] = useState<{ file: NoteImage; mode: 'pdf' | 'text' | 'markdown'; text: string; loading: boolean } | null>(null);
  // Full-screen image lightbox (same pattern as NoteInsightsRail)
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);

  const team = note.assigned_persons ?? [];
  const customers = note.assigned_customers ?? [];
  const tags = note.tags ?? [];
  const assignedIds = useMemo(() => new Set(team.map(p => p.id)), [team]);
  const customerIds = useMemo(() => new Set(customers.map(c => c.id)), [customers]);

  const loadActionItems = () => getActionItems({ note_id: note.id, limit: 100 }).then(setActionItems).catch(() => {});
  const loadImages = () => getNoteImages(note.id).then(setImages).catch(() => {});
  const loadHighlights = () => getProductHighlights().then(setHighlights).catch(() => {});
  const loadLinks = () => getNoteLinks(note.id).then(setLinks).catch(() => {});
  const loadExtOpps = () => getOpportunities({ account_id: accountId })
    .then(d => setExtOpps(d.filter(o => (o.note_ids ?? []).includes(note.id)))).catch(() => {});

  useAgentDataChanged((change) => {
    if (change.accountIds.length && !change.accountIds.includes(accountId) && !change.noteIds.includes(note.id)) return;
    if (change.kinds.includes('note')) void loadLinks();
    if (change.kinds.includes('activity')) void loadActionItems();
    if (change.kinds.includes('opportunity')) void loadExtOpps();
  });

  useEffect(() => {
    setActionItems([]); setImages([]); setLinks([]); setExtOpps([]); setSummary(null); setSummaryContext([]); setPreview(null); setSummaryExpanded(false);
    setAddingAI(false); setAddingTeam(false); setAddingCustomer(false); setAddingTag(false);
    setAddingLink(false); setPickTarget(''); setPickType('related'); setAccountNotes([]);
    setAddingExtLink(false); setNewLinkTitle(''); setNewLinkUrl('');
    if (!note?.id) return;
    loadActionItems(); loadImages(); loadHighlights(); loadLinks(); loadExtOpps();
  }, [note?.id]);

  // lazy-load account notes for the link picker
  useEffect(() => {
    if (addingLink && accountNotes.length === 0)
      getAllAccountNotes(accountId)
        .then(d => setAccountNotes(d.filter(n => n.id !== note.id))).catch(() => {});
  }, [addingLink, accountId, note.id, accountNotes.length]);

  // also show a summary generated from the note toolbar here
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d?.noteId === note.id && typeof d.summary === 'string') { setSummary(d.summary); setSummaryContext(d.context ?? []); }
    };
    window.addEventListener('note-summary-generated', on);
    return () => window.removeEventListener('note-summary-generated', on);
  }, [note.id]);

  // sensitive notes: follow the reveal toggle of the note panel (masked by default)
  useEffect(() => {
    setRevealed(false);
    const on = (e: Event) => { const d = (e as CustomEvent).detail; if (d?.noteId === note.id) setRevealed(!!d.revealed); };
    window.addEventListener('note-reveal-changed', on);
    return () => window.removeEventListener('note-reveal-changed', on);
  }, [note.id]);

  // an activity drafted from this note was saved → refresh the Action Items tile
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent).detail?.noteId === note.id) loadActionItems(); };
    window.addEventListener('note-activity-created', on);
    return () => window.removeEventListener('note-activity-created', on);
  }, [note.id]);

  // close the attachment preview / lightbox on Escape (shared Esc stack)
  useEscapeClose(() => { setPreview(null); setLightbox(null); }, !!preview || !!lightbox);

  // lazy-load pickers
  useEffect(() => {
    if (addingAI && accountActionItems.length === 0)
      getActionItems({ account_id: accountId, limit: 200 })
        .then(d => setAccountActionItems(d.filter(a => !(a.note_ids ?? []).includes(note.id)))).catch(() => {});
  }, [addingAI, accountId, note.id, accountActionItems.length]);
  useEffect(() => {
    setAccountPersons([]);
    setAccountPersonIds(new Set());
    setAccountCustomers([]);
    setAccountCustomerIds(new Set());
  }, [accountId]);
  useEffect(() => {
    if (!addingTeam || accountPersons.length > 0) return;
    let active = true;
    getAccountPersons(accountId)
      .then((accountScoped) => {
        if (!active) return;
        const scopedIds = new Set(accountScoped.map(p => p.id));
        setAccountPersonIds(scopedIds);
        setAccountPersons(accountScoped);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [addingTeam, accountId, accountPersons.length]);
  useEffect(() => {
    if (!addingCustomer || accountCustomers.length > 0) return;
    let active = true;
    getCustomers({ account_id: accountId, limit: 500 })
      .then((accountScoped) => {
        if (!active) return;
        const scopedIds = new Set(accountScoped.map(c => c.id));
        setAccountCustomerIds(scopedIds);
        setAccountCustomers(accountScoped);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [addingCustomer, accountId, accountCustomers.length]);
  useEffect(() => {
    if ((!showNewCustomer && !showNewPerson) || allAccounts.length > 0) return;
    let active = true;
    getAccounts({ limit: 500 })
      .then(d => { if (active) setAllAccounts(d); })
      .catch(() => {});
    return () => { active = false; };
  }, [showNewCustomer, showNewPerson, allAccounts.length]);
  useEffect(() => {
    if (!showNewPerson || roles.length > 0) return;
    let active = true;
    getRoles()
      .then(d => { if (active) setRoles(d); })
      .catch(() => {});
    return () => { active = false; };
  }, [showNewPerson, roles.length]);

  const doneCount = useMemo(() => actionItems.filter(a => a.status === 'completed').length, [actionItems]);

  // products and tags with a wiki page (Personal sources): their chip opens the page
  const wikiTopics = useWikiTopics();

  // keywords = product-highlight dictionary terms found in this note
  const matchedKeywords = useMemo(() => {
    const hay = ((note.title || '') + ' ' + (note.content || '')).toLowerCase();
    return highlights.filter(p => hay.indexOf((p.product_name || '').toLowerCase()) !== -1);
  }, [highlights, note.title, note.content]);

  // ---- persistence ----
  const persist = async (patch: Parameters<typeof updateNote>[1]) => {
    setBusy(true);
    try { const u = await updateNote(note.id, patch); onNoteUpdate?.(u); }
    catch { /* ignore */ } finally { setBusy(false); }
  };
  const reloadNote = () => { getNote(note.id).then(u => onNoteUpdate?.(u)).catch(() => {}); };
  const assignPerson = (id: number) => { if (!assignedIds.has(id)) persist({ assigned_person_ids: [...team.map(p => p.id), id] }); };
  const unassignPerson = (id: number) => persist({ assigned_person_ids: team.map(p => p.id).filter(x => x !== id) });
  const assignCustomer = (id: number) => { if (!customerIds.has(id)) persist({ customer_ids: [...customers.map(c => c.id), id] }); };
  const unassignCustomer = (id: number) => persist({ customer_ids: customers.map(c => c.id).filter(x => x !== id) });

  const openNewPerson = () => {
    setNp({ name: teamQuery.trim(), roleId: '' });
    setNpAccountIds([accountId]);
    setShowNewPerson(true);
  };

  const toggleNpAccount = (id: number) =>
    setNpAccountIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  const createNewPerson = async () => {
    const name = np.name.trim();
    if (!name || npBusy) return;
    setNpBusy(true);
    try {
      const created = await createPerson({
        name,
        role_id: np.roleId ? Number(np.roleId) : undefined,
      });
      const accIds = Array.from(new Set([...npAccountIds, accountId]));
      if (accIds.length) await updatePersonAccounts(created.id, accIds);
      const u = await updateNote(note.id, {
        assigned_person_ids: Array.from(new Set([...team.map(p => p.id), created.id])),
      });
      onNoteUpdate?.(u);
      setShowNewPerson(false);
      setAddingTeam(false);
      setTeamQuery('');
      setAccountPersons([]);
      setAccountPersonIds(new Set());
    } catch { /* ignore */ } finally { setNpBusy(false); }
  };

  const openNewCustomer = () => {
    setNc({ name: customerQuery.trim(), title: '', email: '', phone: '', address: '' });
    setNcAccountIds([accountId]);
    setShowNewCustomer(true);
  };

  const toggleNcAccount = (id: number) =>
    setNcAccountIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  const addTag = (raw: string) => {
    const t = raw.trim(); if (!t) return;
    if (tags.some(x => x.toLowerCase() === t.toLowerCase())) { setNewTag(''); return; }
    persist({ tags: [...tags, t] }); setNewTag('');
  };
  const removeTag = (t: string) => persist({ tags: tags.filter(x => x !== t) });

  const createAI = async () => {
    const title = newAITitle.trim(); if (!title) return;
    try { await createActionItem({ account_id: accountId, title, status: 'open', note_ids: [note.id] }); setNewAITitle(''); setAddingAI(false); loadActionItems(); } catch { /* ignore */ }
  };
  const linkAI = async () => {
    if (!linkAIId) return;
    const item = accountActionItems.find(a => a.id === linkAIId);
    const ids = Array.from(new Set([...(item?.note_ids ?? []), note.id]));
    try { await updateActionItem(Number(linkAIId), { note_ids: ids }); setLinkAIId(''); setAddingAI(false); setAccountActionItems([]); loadActionItems(); } catch { /* ignore */ }
  };
  const removeAI = async (item: ActionItem) => {
    try { await updateActionItem(item.id, { note_ids: (item.note_ids ?? []).filter(n => n !== note.id) }); loadActionItems(); } catch { /* ignore */ }
  };

  const createNewCustomer = async () => {
    const name = nc.name.trim(); if (!name || ncBusy) return;
    setNcBusy(true);
    try {
      const created = await createCustomer({
        name,
        title: nc.title.trim() || undefined,
        email: nc.email.trim() || undefined,
        phone: nc.phone.trim() || undefined,
        address: nc.address.trim() || undefined,
      });
      const accIds = Array.from(new Set([...ncAccountIds, accountId]));
      if (accIds.length) await updateCustomerAccounts(created.id, accIds);
      const u = await updateNote(note.id, { customer_ids: [...customers.map(c => c.id), created.id] });
      onNoteUpdate?.(u);
      setShowNewCustomer(false);
      setAddingCustomer(false);
      setCustomerQuery('');
      setAccountCustomers([]);
      setAccountCustomerIds(new Set());
    } catch { /* ignore */ } finally { setNcBusy(false); }
  };

  // Keywords are search-only (auto-detected); "+" promotes one into a tag.
  const promoteKeyword = (name: string) => {
    if (tags.some(x => x.toLowerCase() === name.toLowerCase())) return;
    persist({ tags: [...tags, name] });
  };

  // Links (related notes)
  const addLink = async () => {
    if (!pickTarget) return;
    try { await createNoteLink(note.id, { target_note_id: Number(pickTarget), link_type: pickType }); setAddingLink(false); setPickTarget(''); setPickType('related'); loadLinks(); } catch { /* ignore */ }
  };
  const removeLink = async (id: number) => { try { await deleteNoteLink(id); loadLinks(); } catch { /* ignore */ } };
  const goToNote = (id: number) => navigate(`/?account=${accountId}&note=${id}`);

  // External links (opportunities / Mural / other URLs)
  const addExtLink = async () => {
    const title = newLinkTitle.trim(); const link = newLinkUrl.trim();
    if (!title || !link) return;
    try { await createOpportunity({ title, link, account_id: accountId, note_ids: [note.id] }); setNewLinkTitle(''); setNewLinkUrl(''); setAddingExtLink(false); loadExtOpps(); }
    catch (error) { showToast(`Could not save the link. ${getErrorMessage(error)}`, 'error'); }
  };
  const removeExtLink = async (o: Opportunity) => {
    try { await updateOpportunity(o.id, { remove_note_ids: [note.id] }); loadExtOpps(); } catch { /* ignore */ }
  };

  const onFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file || !note.id) return;
    setUploadBusy(true);
    uploadFile(file, note.id, shouldAutoVectorize(file)).then(loadImages).catch(() => {}).finally(() => setUploadBusy(false));
  };

  const handleDeleteAttachment = (id: string, name: string) => {
    setPendingAttachDelete({ id, name });
  };

  const confirmDeleteAttachment = async () => {
    if (!pendingAttachDelete) return;
    const { id } = pendingAttachDelete;
    setPendingAttachDelete(null);
    setImages(list => list.filter(im => im.id !== id)); // optimistic
    try { await deleteImage(id); }
    catch { loadImages(); } // restore on failure
  };

  // Open an attachment in an in-app preview. Images → full lightbox.
  // PDF → embedded iframe. Markdown → rendered ReactMarkdown. Everything else → plain text.
  const openPreview = (file: NoteImage) => {
    const name = (file.original_filename || file.filename || '').toLowerCase();
    const mime = (file.mime_type || '').toLowerCase();
    // HTML is never rendered by the API (it is always served as a download); it falls through to the text preview below
    // Image → full-screen black-backdrop lightbox (NoteViewer style)
    if ((file.kind ?? 'image') === 'image' && mime.startsWith('image/')) {
      setLightbox({ src: getImageUrl(file.id), alt: file.original_filename || file.filename });
      return;
    }
    // PDF → embedded iframe
    if (mime.includes('pdf') || name.endsWith('.pdf')) {
      setPreview({ file, mode: 'pdf', text: '', loading: false });
      return;
    }
    // Markdown → fetch text, render with ReactMarkdown
    if (name.endsWith('.md') || mime === 'text/markdown') {
      setPreview({ file, mode: 'markdown', text: '', loading: true });
      getFileText(file.id)
        .then(r => setPreview(p => (p && p.file.id === file.id ? { ...p, text: r.text || '', loading: false } : p)))
        .catch(() => setPreview(p => (p && p.file.id === file.id ? { ...p, text: 'Could not load a preview for this file.', loading: false } : p)));
      return;
    }
    // Everything else → plain text
    setPreview({ file, mode: 'text', text: '', loading: true });
    getFileText(file.id)
      .then(r => setPreview(p => (p && p.file.id === file.id ? { ...p, text: r.text || '(no readable text in this file)', loading: false } : p)))
      .catch(() => setPreview(p => (p && p.file.id === file.id ? { ...p, text: 'Could not load a preview for this file.', loading: false } : p)));
  };

  // A stopped summary leaves the tile as it was before (the earlier summary, or empty).
  const restoreSummary = () => {
    const before = summaryBefore.current;
    summaryBefore.current = null;
    setSummary(before?.summary ?? '');
    setSummaryContext(before?.context ?? []);
    setSummarizing(false);
  };
  const stopSummary = () => { summaryRequest.stop(); restoreSummary(); };

  const handleSummarize = async () => {
    if (summarizing) { stopSummary(); return; } // second click stops it
    setSummarizing(true);
    setAiError(null);
    summaryBefore.current = { summary: summary ?? '', context: summaryContext };
    const signal = summaryRequest.start();
    try { setSummary(''); setSummaryContext([]); const { done: r } = await summarizeNoteStream(note.id, accountId, { signal, onToken: (_p, text) => setSummary(text) }); setSummary(r.summary); setSummaryContext(r.context_attachments ?? []); }
    catch (e) {
      if (isAiStopped(e)) { if (!signal.aborted) restoreSummary(); } // stopped here or from the AI indicator
      else { setSummary(''); setAiError(describeAiError(e, 'summarize this note')); refreshAiActivity(); }
    }
    finally { if (!signal.aborted) setSummarizing(false); }
  };

  const teamCandidates = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    return accountPersons
      .filter(p =>
        !assignedIds.has(p.id) &&
        (!q || p.name.toLowerCase().includes(q) || (p.role?.name || p.role_type || '').toLowerCase().includes(q))
      )
      .sort((a, b) => {
        const aAccount = accountPersonIds.has(a.id);
        const bAccount = accountPersonIds.has(b.id);
        if (aAccount && !bAccount) return -1;
        if (!aAccount && bAccount) return 1;
        return a.name.localeCompare(b.name);
      });
  }, [accountPersons, accountPersonIds, assignedIds, teamQuery]);

  const teamCandidateGroups = useMemo(() => {
    const groups = new Map<string, Person[]>();
    for (const p of teamCandidates) {
      const key = p.role?.name || p.role_type || 'Other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(p);
    }
    return Array.from(groups.entries());
  }, [teamCandidates]);

  const customerCandidates = useMemo(() => {
    const q = customerQuery.trim().toLowerCase();
    return accountCustomers
      .filter(c =>
        !customerIds.has(c.id) &&
        (!q || c.name.toLowerCase().includes(q) || (c.title || '').toLowerCase().includes(q))
      )
      .sort((a, b) => {
        const aAccount = accountCustomerIds.has(a.id);
        const bAccount = accountCustomerIds.has(b.id);
        if (aAccount && !bAccount) return -1;
        if (!aAccount && bAccount) return 1;
        return a.name.localeCompare(b.name);
      });
  }, [accountCustomers, accountCustomerIds, customerIds, customerQuery]);

  // Hide this tile on every note (eye-off, shown on hover and keyboard focus) and the fold arrow next to it.
  // data-ai-exempt: on the AI summary tile both stay usable while AI is switched off (the rest of the tile is greyed).
  const TileChevron = ({ k, label, className = '' }: { k: SideTileKey; label: string; className?: string }) => (
    <span className={`bento-ttools ${className}`} data-ai-exempt>
    <button
      type="button"
      className="bento-thide"
      onClick={() => hideTile(k)}
      title={`Hide ${label} on every note (Settings, Appearance shows it again)`}
      aria-label={`Hide ${label} on every note`}
    >
      <EyeOff className="w-3.5 h-3.5" />
    </button>
    <button
      type="button"
      className="bento-tchev"
      onClick={() => toggleTile(k)}
      aria-expanded={!isClosed(k)}
      title={isClosed(k) ? `Expand ${label}` : `Collapse ${label}`}
    >
      <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isClosed(k) ? '-rotate-90' : ''}`} />
    </button>
    </span>
  );

  // "Show all for the account": opens that section in the account panel (replaces this column)
  const ShowAllBtn = ({ section, label }: { section: AccountSection; label: string }) =>
    onOpenAccountSection ? (
      <button type="button" className="bxp-showall" onClick={() => onOpenAccountSection(section)} title={`Show all ${label} of the account`} aria-label={`Show all ${label} of the account`}>
        <LayoutList className="w-3.5 h-3.5" />
      </button>
    ) : null;

  const AddBtn = ({ on, onClick }: { on: boolean; onClick: () => void }) => (
    <button className={`bento-add ${on ? 'on' : ''}`} onClick={onClick} title="Add">
      {on ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />} {on ? 'Close' : 'Add'}
    </button>
  );

  return (
    <div className="bento-cols">
      {/* LEFT: the note itself */}
      {notePanel}

      {/* RIGHT: people + metadata cards — collapsible to icon strip */}
      {sidePanel ? sidePanel : sideCollapsed ? (
        /* ── COLLAPSED icon strip ──────────────────────────────────── */
        <div className="bento-side-collapsed">
          {[
            { tile: 'actions' as SideTileKey, icon: <ListChecks className="w-4 h-4" />, label: 'Action Items', count: actionItems.length, color: '#B7791F' },
            { tile: 'related' as SideTileKey, icon: <Link2 className="w-4 h-4" />, label: 'Related Notes', count: links.length + (note.parent_note ? 1 : 0), color: '#6D4FC2' },
            { tile: 'links' as SideTileKey, icon: <LinkIcon className="w-4 h-4" />, label: 'Links', count: extOpps.length, color: '#245A9E' },
            { tile: 'team' as SideTileKey, icon: <Users className="w-4 h-4" />, label: 'Team', count: team.length, color: '#7c3aed' },
            { tile: 'team' as SideTileKey, icon: <Contact className="w-4 h-4" />, label: 'Customers', count: customers.length, color: '#d97706' },
            { tile: 'tags' as SideTileKey, icon: <Tag className="w-4 h-4" />, label: 'Tags', count: (note.tags ?? []).length, color: '#0891b2' },
            { tile: 'keywords' as SideTileKey, icon: <Hash className="w-4 h-4" />, label: 'Keywords', count: matchedKeywords.length, color: '#2563eb' },
            { tile: 'attachments' as SideTileKey, icon: <ImageIcon className="w-4 h-4" />, label: 'Attachments', count: images.length, color: '#059669' },
            { tile: 'ai' as SideTileKey, icon: <Sparkles className="w-4 h-4" />, label: summary ? 'Summary' : 'Summarize', count: null, color: summary ? '#2563eb' : '#6b7280' },
          ].filter(({ tile }) => shown(tile)).map(({ icon, label, count, color }) => (
            <div key={label} className="relative group" data-ai-control={label === 'Summarize' || label === 'Summary' ? '' : undefined}>
              <button
                onClick={label === 'Summarize' || label === 'Summary' ? handleSummarize : () => onSideCollapsedChange(false)}
                title={label === 'Summarize' || label === 'Summary' ? (summarizing ? 'Summarizing… click to stop' : label) : label}
                className="bento-side-icon-btn"
                style={{ color }}
              >
                {icon}
                {count !== null && count > 0 && (
                  <span className="bento-side-badge">{count > 99 ? '99+' : count}</span>
                )}
              </button>
              <div className="bento-side-tooltip">{label}</div>
            </div>
          ))}
        </div>
      ) : (
        /* ── EXPANDED panel ────────────────────────────────────────── */
        <div className="bento-side">
      {NOTE_TILES.every(t => hiddenTiles.has(t.key)) && (
        <p className="bento-tiles-none">All tiles next to a note are hidden. <Link to="/settings?section=appearance">Show them in Settings, Appearance</Link>.</p>
      )}
      {/* ACTION ITEMS */}
      {shown('actions') && (
      <section className={`bento-tile t-actions${closedCls('actions')}`}>
        <div className="bento-thead">
          <span className="bento-ticon ic-emerald"><ListChecks className="w-4 h-4" /></span>
          <h3 className="bento-tlabel">Action Items</h3>
          <span className="bento-tcount">{doneCount} / {actionItems.length}</span>
          <ShowAllBtn section="activities" label="activities" />
          {!note.is_sensitive && featureEnabled('promises_tracker') && (
            <button className="bento-add pr-find" onClick={() => window.dispatchEvent(new CustomEvent(FIND_PROMISES_EVENT, { detail: { noteId: note.id } }))}
              title="Find promises: every commitment in this note, to review and create as activities" aria-label="Find promises">
              <Handshake className="w-4 h-4" aria-hidden="true" /> <span className="sr-only">Promises</span>
            </button>
          )}
          <AddBtn on={addingAI} onClick={() => setAddingAI(a => !a)} />
          <TileChevron k="actions" label="Action Items" />
        </div>
        <PromisesNudge note={note} onCreated={() => loadActionItems()} />
        {addingAI && (
          <div className="bento-addform">
            <div className="row">
              <input className="bento-input" value={newAITitle} placeholder="New action item…"
                onChange={e => setNewAITitle(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') createAI(); }} />
              <button className="bento-btn primary" disabled={!newAITitle.trim()} onClick={createAI}>Create</button>
            </div>
            <div className="row">
              <BubblePicker
                items={accountActionItems.map(a => ({ id: a.id, label: a.title, hint: a.due_date ? fmtDate(a.due_date) : undefined }))}
                value={linkAIId}
                onChange={setLinkAIId}
                placeholder="Link existing…"
                emptyText="No other activities on this account"
              />
              <button className="bento-btn" disabled={!linkAIId} onClick={linkAI}>Link</button>
            </div>
          </div>
        )}
        <div className="bento-tbody">
          {actionItems.length === 0 ? <p className="bento-empty-line">No action items</p> : actionItems.map(item => {
            const st = STATUS_META[item.status] ?? STATUS_META.open;
            const done = item.status === 'completed';
            const over = isOverdue(item.due_date, item.status);
            return (
              <div key={item.id} className={`bento-ai-item ${done ? 'done' : ''}`}>
                <span className={`bento-ck ${done ? 'done' : ''}`}>{done && <Check className="w-3 h-3" />}</span>
                <button className="bento-ai-text" onClick={() => (onOpenAccountSection ? onOpenAccountSection('activities', item.id) : onNavigateToActivity?.(item.id))} title={onOpenAccountSection ? 'Open this activity' : 'Open in Activities'}>
                  <span className="bento-ai-row1">
                    <span className={`bento-stat ${st.cls}`}>{st.label}</span>
                    <span className="bento-ai-title">{item.title}</span>
                  </span>
                  <span className="bento-ai-foot">
                    {(item.assigned_persons ?? []).slice(0, 3).map(p => (
                      <span key={p.id} className="bento-mini-av" title={p.name} style={pastelAvatar(p.name, isDarkMode())}>{initials(p.name)}</span>
                    ))}
                    {item.due_date && (
                      <span className={`bento-due ${over ? 'over' : ''}`}>
                        <Calendar className="w-3 h-3" />{over ? 'Overdue · ' : ''}{fmtDate(item.due_date)}
                      </span>
                    )}
                  </span>
                </button>
                <button className="bento-x" title="Remove from this note" onClick={() => removeAI(item)}><X className="w-3 h-3" /></button>
              </div>
            );
          })}
        </div>
      </section>
      )}

      {/* LINKS — related notes (bidirectional + parent) */}
      {shown('related') && (
      <section className={`bento-tile t-links${closedCls('related')}`}>
        <div className="bento-thead">
          <span className="bento-ticon ic-violet"><Link2 className="w-4 h-4" /></span>
          <h3 className="bento-tlabel">Related Notes</h3>
          <span className="bento-tcount">{links.length + (note.parent_note ? 1 : 0)}</span>
          <AddBtn on={addingLink} onClick={() => setAddingLink(a => !a)} />
          <TileChevron k="related" label="Related Notes" />
        </div>
        {addingLink && (
          <div className="bento-addform">
            <BubblePicker
              items={accountNotes.map(n => ({ id: n.id, label: n.title, hint: fmtDate(n.created_at) }))}
              value={pickTarget}
              onChange={setPickTarget}
              placeholder="Select a note…"
              emptyText="No other notes on this account"
            />
            <div className="bx-linktypes" role="radiogroup" aria-label="Link type">
              {LINK_TYPE_OPTIONS.map(t => (
                <button key={t} type="button" role="radio" aria-checked={pickType === t} className={pickType === t ? 'is-on' : ''} onClick={() => setPickType(t)}>{t}</button>
              ))}
            </div>
            <div className="row">
              <button className="bento-btn primary" disabled={!pickTarget} onClick={addLink}>Link</button>
            </div>
          </div>
        )}
        <div className="bento-tbody">
          {links.length === 0 && !note.parent_note ? <p className="bento-empty-line">No linked notes</p> : (
            <>
              {/* mock C "Reasons": a switch by link kind, then the linked notes as compact chips */}
              <div className="bx-lseg" role="group" aria-label="Show linked notes">
                {(['all', 'thread', 'related'] as const).map(k => (
                  <button key={k} type="button" aria-pressed={linkSeg === k} onClick={() => setLinkSeg(k)}>
                    {k === 'all' ? 'All' : k === 'thread' ? 'Follows' : 'Related'}
                  </button>
                ))}
              </div>
              <div className="bx-lchips">
                {note.parent_note && linkSeg !== 'related' && (
                  <span className="bx-lchip is-thread">
                    <button type="button" onClick={() => goToNote(note.parent_note!.id)} title={`Parent: ${note.parent_note.title}`}>
                      <CornerLeftUp className="w-3 h-3" aria-hidden="true" /><em>parent</em> · {note.parent_note.title}
                    </button>
                  </span>
                )}
                {links.filter(l => linkSeg === 'all' || (linkSeg === 'related') === !THREAD_TYPES.has(l.link_type)).map(link => {
                  const outgoing = link.source_note_id === note.id;
                  const otherTitle = outgoing ? link.target_note_title : link.source_note_title;
                  const otherId = outgoing ? link.target_note_id : link.source_note_id;
                  return (
                    <span key={link.id} className={`bx-lchip ${THREAD_TYPES.has(link.link_type) ? 'is-thread' : 'is-rel'} ${LINK_TYPE_CLS[link.link_type] ?? 'lt-ref'}`}>
                      <button type="button" onClick={() => goToNote(otherId)} title={`${link.link_type} (${outgoing ? 'from this note' : 'to this note'}): ${otherTitle}`}>
                        {outgoing ? <ArrowRight className="w-3 h-3" aria-hidden="true" /> : <ArrowLeft className="w-3 h-3" aria-hidden="true" />}
                        <em>{link.link_type}</em> · {otherTitle}
                      </button>
                      <button type="button" className="bx-lchip-x" title="Remove link" aria-label={`Remove link to ${otherTitle}`} onClick={() => removeLink(link.id)}><X className="w-3 h-3" /></button>
                    </span>
                  );
                })}
              </div>
            </>
          )}
          <RelatedSuggestions
            noteId={note.id}
            accountId={accountId}
            isSensitive={!!note.is_sensitive}
            refreshKey={links.map(l => l.id).join(',')}
            onLinked={() => { void loadLinks(); }}
            onOpen={(id, acc) => navigate(`/?account=${acc}&note=${id}`)}
          />
        </div>
      </section>
      )}

      {/* EXTERNAL LINKS — Salesforce opportunities + Mural / other URLs */}
      {shown('links') && (
      <section className={`bento-tile t-extlinks${closedCls('links')}`}>
        <div className="bento-thead">
          <span className="bento-ticon ic-amber"><LinkIcon className="w-4 h-4" /></span>
          <h3 className="bento-tlabel">Links</h3>
          <span className="bento-tcount">{extOpps.length}</span>
          <ShowAllBtn section="links" label="links" />
          <AddBtn on={addingExtLink} onClick={() => setAddingExtLink(a => !a)} />
          <TileChevron k="links" label="Links" />
        </div>
        {addingExtLink && (
          <div className="bento-addform">
            <input className="bento-input" value={newLinkTitle} placeholder="Title…" onChange={e => setNewLinkTitle(e.target.value)} />
            <div className="row">
              <input className="bento-input" value={newLinkUrl} placeholder="https:// or Mural URL…" onChange={e => setNewLinkUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addExtLink(); }} />
              <button className="bento-btn primary" disabled={!newLinkTitle.trim() || !newLinkUrl.trim()} onClick={addExtLink}>Add</button>
            </div>
            <button className="bento-btn" onClick={() => setPickingExtLink(true)}>Assign existing…</button>
          </div>
        )}
        <div className="bento-tbody">
          {extOpps.length === 0 ? <p className="bento-empty-line">No external links</p> : extOpps.map(o => {
            const info = getLinkIconInfo(o.link);
            return (
              <div key={o.id} className="bento-link-row">
                {o.is_salesforce ? (
                  <>
                    {/* Salesforce opportunities open their detail page in Bublex; the icon goes to Salesforce. */}
                    <button className="bento-link" onClick={() => (onOpenOpportunity ? onOpenOpportunity(o.id) : navigate(`/opportunities/${o.id}`))} title={`${o.title}\nOpen opportunity details`}>
                      <span className="ar bento-svc">{info.icon}</span>
                      <span className="bento-link-t">{o.title}</span>
                      <span className="bento-ltype lt-ref">{info.name}</span>
                    </button>
                    <a className="bento-x" href={o.link} target="_blank" rel="noreferrer" title={`Open in ${info.name}`}><ExternalLink className="w-3 h-3" /></a>
                  </>
                ) : (
                <a className="bento-link" href={o.link} target="_blank" rel="noreferrer" title={o.title}>
                  <span className="ar bento-svc">{info.icon}</span>
                  <span className="bento-link-t">{o.title}</span>
                  <span className="bento-ltype lt-ref">{info.name}</span>
                </a>
                )}
                <button className="bento-x" title="Remove link" onClick={() => removeExtLink(o)}><X className="w-3 h-3" /></button>
              </div>
            );
          })}
        </div>
      </section>
      )}


      {/* TEAM — collapse toggle lives here, aligned with the note header row */}
      {shown('team') && (
      <section className={`bento-tile t-team alt${closedCls('team')}`}>
        <div className="bento-thead">
          <span className="bento-ticon ic-violet"><Users className="w-4 h-4" /></span>
          <h3 className="bento-tlabel">People</h3>
          <ShowAllBtn section="people" label="people" />
          <AddBtn on={addingTeam} onClick={() => setAddingTeam(a => !a)} />
          <TileChevron k="team" label="People" className="ml-auto" />
        </div>
        {addingTeam && (
          <div className="bento-addform">
            <div className="row">
              <input className="bento-input" value={teamQuery} placeholder="Search people…" onChange={e => setTeamQuery(e.target.value)} />
              <button className="bento-btn primary" onClick={openNewPerson} title={teamQuery.trim() ? `Create ${teamQuery.trim()}` : 'Create a new person'}>
                <Plus className="w-3 h-3" /> New
              </button>
            </div>
            <div className="bento-pickscroll">
              {teamCandidateGroups.length === 0 ? (
                <div>
                  <p className="bento-empty-line">{accountPersons.length === 0 ? 'Loading…' : 'No matching people'}</p>
                  {accountPersons.length > 0 && teamQuery.trim() && (
                    <button className="bento-pickrow" disabled={busy} onClick={openNewPerson}>
                      <span className="grow">Create "{teamQuery.trim()}"</span><Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ) : teamCandidateGroups.map(([role, people]) => (
                <div key={role}>
                  <div className="text-[10px] font-bold uppercase tracking-wide text-apple-gray-500 px-1 py-0.5">{role}</div>
                  {people.map(p => (
                    <button key={p.id} className="bento-pickrow" disabled={busy} onClick={() => assignPerson(p.id)}>
                      <span className="bento-rdot" style={{ background: p.role?.color || '#8e8e93' }} />
                      <span className="grow">{p.name}</span>
                      {!accountPersonIds.has(p.id) && <span className="rounded-full bg-apple-gray-100 px-1.5 py-0.5 text-[9px] font-medium text-apple-gray-600">Other</span>}
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="bento-tbody">
          {team.length === 0 ? <p className="bento-empty-line">No one assigned</p> : team.map(p => (
            <div key={p.id} className={`bento-member${p.archived_at ? ' is-archived-chip' : ''}`}>
              <span className="bento-av" style={pastelAvatar(p.name, isDarkMode())}>{initials(p.name)}</span>
              <span className="bento-member-txt">
                <b role="button" tabIndex={0} style={{ cursor: 'pointer' }} title="Show details"
                  onClick={() => setContactDetails({ kind: 'person', id: p.id, roleId: p.role_id ?? null, name: p.name, title: p.title, email: p.email, phone: p.phone, address: p.address, context: p.role?.name || p.role_type, archived: !!p.archived_at })}
                  onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.click(); }}>{p.name}{p.archived_at && <span className="archived-pill">archived</span>}</b>
                <span className="bento-role"><span className="bento-rdot" style={{ background: p.role?.color || '#8e8e93' }} />{p.role?.name || p.role_type || '—'}</span>
              </span>
              <button className="bento-x" title="Remove" onClick={() => unassignPerson(p.id)}><X className="w-3 h-3" /></button>
            </div>
          ))}
        </div>
        <div className="bento-subhead">
          <span>Customer</span>
          <AddBtn on={addingCustomer} onClick={() => setAddingCustomer(a => !a)} />
        </div>
        {addingCustomer && (
          <div className="bento-addform">
            <div className="row">
              <input className="bento-input" value={customerQuery} placeholder="Search customers…" onChange={e => setCustomerQuery(e.target.value)} />
              <button className="bento-btn primary" onClick={openNewCustomer} title="Create a new customer / business partner">
                <Plus className="w-3 h-3" /> New
              </button>
            </div>
            <div className="bento-pickscroll">
              {customerCandidates.length === 0 ? (
                <div>
                  <p className="bento-empty-line">{accountCustomers.length === 0 ? 'No contacts available.' : 'No matching contacts'}</p>
                  {customerQuery.trim() && (
                    <button className="bento-pickrow" disabled={busy} onClick={openNewCustomer}>
                      <span className="grow">Create "{customerQuery.trim()}"</span><Plus className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ) : customerCandidates.map(c => (
                <button key={c.id} className="bento-pickrow" disabled={busy} onClick={() => assignCustomer(c.id)}>
                  <span className="grow">{c.name}{c.title ? <em> · {c.title}</em> : ''}</span>
                  <Plus className="w-3.5 h-3.5" />
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="bento-tbody">
          {customers.length === 0 ? <p className="bento-empty-line">No customers</p> : customers.map(c => (
            <div key={c.id} className={`bento-member${c.archived_at ? ' is-archived-chip' : ''}`}>
              <span className="bento-av" style={pastelAvatar(c.name, isDarkMode())}>{initials(c.name)}</span>
              <span className="bento-member-txt"><b role="button" tabIndex={0} style={{ cursor: 'pointer' }} title="Show details"
                onClick={() => setContactDetails({ kind: 'customer', id: c.id, name: c.name, title: c.title, email: c.email, phone: c.phone, address: c.address, archived: !!c.archived_at })}
                onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.click(); }}>{c.name}{c.archived_at && <span className="archived-pill">archived</span>}</b>{c.title && <span className="bento-role">{c.title}</span>}</span>
              <button className="bento-x" title="Remove" onClick={() => unassignCustomer(c.id)}><X className="w-3 h-3" /></button>
            </div>
          ))}
        </div>
      </section>
      )}

      {/* TAGS + KEYWORDS — two smaller cards sharing one cell */}
      {(shown('tags') || shown('keywords')) && (
      <div className="bento-pair t-tagskw">
        {shown('tags') && (
        <section className={`bento-tile bento-tile-sm alt${closedCls('tags')}`}>
          <div className="bento-thead">
            <span className="bento-ticon ic-cyan"><Tag className="w-4 h-4" /></span>
            <h3 className="bento-tlabel">Tags</h3>
            <span className="bento-tcount">{tags.length}</span>
            <AddBtn on={addingTag} onClick={() => setAddingTag(a => !a)} />
            <TileChevron k="tags" label="Tags" className="ml-auto" />
          </div>
          {addingTag && (
            <div className="bento-addform">
              <div className="row">
                <input className="bento-input" value={newTag} placeholder="New tag…"
                  onChange={e => setNewTag(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addTag(newTag); }} />
                <button className="bento-btn primary" disabled={!newTag.trim()} onClick={() => addTag(newTag)}>Add</button>
              </div>
            </div>
          )}
          <div className="bento-tbody bento-tagcloud">
            {tags.length === 0 ? <p className="bento-empty-line">No tags</p> : tags.map(t => (
              <span key={t} className="bento-tag"><WikiChipLabel name={t} topic={topicFor(wikiTopics, 'tags', t)} /><button className="bento-tagx" onClick={() => removeTag(t)} title="Remove tag"><X className="w-2.5 h-2.5" /></button></span>
            ))}
          </div>
        </section>
        )}

        {/* KEYWORDS — search-only (auto-detected); "+" promotes a keyword to a tag */}
        {shown('keywords') && (
        <section className={`bento-tile bento-tile-sm alt${closedCls('keywords')}`}>
          <div className="bento-thead">
            <span className="bento-ticon ic-blue"><Hash className="w-4 h-4" /></span>
            <h3 className="bento-tlabel">Keywords</h3>
            <span className="bento-tcount">{matchedKeywords.length}</span>
            <TileChevron k="keywords" label="Keywords" className="ml-auto" />
          </div>
          <div className="bento-tbody bento-tagcloud">
            {matchedKeywords.length === 0 ? <p className="bento-empty-line">No keywords detected</p> : matchedKeywords.map(k => (
              <span key={k.id} className={`bento-tag ${k.is_competitor ? 'comp' : ''}`}><WikiChipLabel name={k.product_name} topic={topicFor(wikiTopics, 'products', k.product_name)} />
                <button className="bento-tagx promote" onClick={() => promoteKeyword(k.product_name)} title="Add as tag"><Plus className="w-2.5 h-2.5" /></button>
              </span>
            ))}
          </div>
        </section>
        )}
      </div>
      )}

      {/* ATTACHMENTS */}
      {shown('attachments') && (
      <section className={`bento-tile t-attach${closedCls('attachments')}`}>
        <div className="bento-thead">
          <span className="bento-ticon ic-amber"><ImageIcon className="w-4 h-4" /></span>
          <h3 className="bento-tlabel">Attachments</h3>
          <span className="bento-tcount">{images.length}</span>
          <button className="bento-add" disabled={uploadBusy} onClick={() => fileInputRef.current?.click()} title="Upload">
            <Plus className="w-3 h-3" /> {uploadBusy ? 'Uploading…' : 'Add'}
          </button>
          <input ref={fileInputRef} type="file" accept={BENTO_FILE_ACCEPT} className="hidden" onChange={onFilePicked} />
          <TileChevron k="attachments" label="Attachments" className="ml-auto" />
        </div>
        <div className="bento-tbody bento-attgrid">
          {images.length === 0 ? <p className="bento-empty-line">No attachments</p> : images.map(img => {
            const isImg = (img.kind ?? 'image') === 'image' && (img.mime_type || '').startsWith('image/');
            const FIcon = fileIconFor(img.mime_type);
            const name = img.original_filename || img.filename;
            return (
              <div key={img.id} className="bento-att group relative">
                {img.is_transcript && <span className="bento-att-tag" title="Transcript"><Mic className="w-2.5 h-2.5" /></span>}
                <AttachmentAiDot file={img} className="absolute top-[3px] right-[3px] z-[2]" />
                <button className="bento-att-inner" onClick={() => openPreview(img)} title={`Preview ${name}`}>
                  <span className="bento-att-ph">{isImg ? <img src={getImageUrl(img.id)} alt={name} /> : <FIcon className="w-5 h-5" />}</span>
                  <span className="bento-att-nm">{name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDeleteAttachment(img.id, name)}
                  title={`Delete ${name}`}
                  className="absolute top-1 right-1 w-5 h-5 rounded flex items-center justify-center bg-white/85 text-apple-gray-500 hover:text-red-600 hover:bg-red-50 opacity-0 group-hover:opacity-100 transition-opacity"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      </section>
      )}

      {/* AI SUMMARY */}
      {/* keeps the grid cell while the tile floats above the other cards */}
      {shown('ai') && (<>
      {summaryExpanded && <div className="t-ai-ph" aria-hidden="true" />}
      <section data-ai-control className={`bento-tile t-ai${summaryExpanded ? ' t-ai-expanded' : ''}${summarySize === 1 ? ' t-ai-tall' : ''}${closedCls('ai')}`}>
        <div className="bento-thead">
          <span className="bento-ticon ai"><Sparkles className="w-4 h-4" /></span>
          <h3 className="bento-tlabel">
            AI summary
            <AiModelPill feature="summary" className="bento-ai-model ml-1.5" />
          </h3>
          {!summaryExpanded && <TileChevron k="ai" label="AI Summary" />}
        </div>
        <div className={`bento-ai-body bento-tbody${note.is_sensitive && !revealed ? ' blur-sm select-none' : ''}`}>
          {summarizing && !summary ? <div className="ai-wait-stack"><AiBubbles variant="field" label="Generating summary…" className="bento-ai-bubbles" /><AiStopButton onStop={stopSummary} /></div>
            : aiError ? <AiInlineError error={aiError} onRetry={() => { void handleSummarize(); }} />
            : summary ? <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ children, href }) => <MdLink href={href}>{children}</MdLink> }}>{summary}</ReactMarkdown>
            : <p className="bento-ai-empty">No summary yet. Generate a one-paragraph recap with key risks and next steps from this note.</p>}
          {!summarizing && <SummaryContext items={summaryContext} blurred={!!note.is_sensitive && !revealed} />}
        </div>
        <div className="bx-ai-actions">
          <button data-ai-control
            className="bento-genbtn bento-genbtn-primary"
            onClick={handleSummarize}
            title={summarizing ? 'Click to stop' : aiStatus.state === 'down' ? 'Generate summary (Ollama is offline)' : summary ? 'Regenerate summary' : 'Generate summary'}
            data-ai-down={aiStatus.state === 'down' ? 'true' : undefined}
            aria-label={summarizing ? 'Stop' : summary ? 'Regenerate summary' : 'Generate summary'}
          >
            <Sparkles className={`w-3.5 h-3.5${summarizing ? ' ai-spinning' : ''}`} /><span className="bento-btn-lbl">{summarizing ? 'Stop' : summary ? 'Again' : 'Generate'}</span>
          </button>
          {featureEnabled('ai_activity_from_note') && (
          <button data-ai-control
            className="bento-genbtn"
            onClick={() => window.dispatchEvent(new CustomEvent('note-draft-activity', { detail: { noteId: note.id } }))}
            disabled={drafting}
            title={drafting ? 'Drafting activity…' : 'Create activity from this note (AI draft)'}
            aria-label="Create activity from this note"
          >
            {drafting ? <AiBubbles /> : <ListPlus className="w-3.5 h-3.5" />}<span className="bento-btn-lbl">{drafting ? 'Drafting…' : 'Activity'}</span>
          </button>
          )}
          <span className="bento-prompt-select"><PromptSelector application="summary" variant="label" /></span>
          <button
            className="bento-expandbtn"
            onClick={() => setSummarySize(s => (s === 2 ? 0 : ((s + 1) as 1 | 2)))}
            title={summarySize === 2 ? 'Back to normal size (Esc)' : summarySize === 1 ? 'Enlarge summary more' : 'Enlarge summary'}
            aria-label={summarySize === 2 ? 'Shrink AI summary' : 'Enlarge AI summary'}
            aria-pressed={summarySize > 0}
            data-step={summarySize}
          >
            {summaryExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </section>
      </>)}
</div>
)}


      {/* image lightbox — full-screen black backdrop (NoteViewer style) */}
      {lightbox && (
        <div role="presentation"
          className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setLightbox(null)}
        >
          <button
            onClick={() => setLightbox(null)}
            title="Close (Esc)"
            className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full"
          >
            <X className="w-6 h-6 text-white" />
          </button>
          <img role="presentation"
            src={lightbox.src}
            alt={lightbox.alt}
            onClick={e => e.stopPropagation()}
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}

      {/* in-app attachment preview (pdf / text / markdown) — no new page */}
      {preview && (
        <div role="presentation" className="bento-preview-overlay" onClick={() => setPreview(null)}>
          <div role="presentation" className="bento-preview" onClick={e => e.stopPropagation()}>
            <div className="bento-preview-hd">
              <span className="bento-preview-nm">{preview.file.original_filename || preview.file.filename}</span>
              <a className="bento-preview-act" href={getDownloadUrl(preview.file.id)} title="Download" download><Download className="w-4 h-4" /></a>
              <button className="bento-preview-act" title="Close" onClick={() => setPreview(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="bento-preview-bd">
              {preview.mode === 'pdf' && <iframe src={getImageUrl(preview.file.id)} title="PDF preview" />}
              {(preview.mode === 'text' || preview.mode === 'markdown') && preview.loading && (
                <p className="bento-preview-msg">Loading preview…</p>
              )}
              {preview.mode === 'text' && !preview.loading && (
                <pre className="bento-preview-text">{preview.text}</pre>
              )}
              {preview.mode === 'markdown' && !preview.loading && (
                <div className="bento-preview-md">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{preview.text}</ReactMarkdown>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {personClose.confirming && (
        <UnsavedChangesDialog onDiscard={personClose.discard} onKeepEditing={personClose.keepEditing} />
      )}
      {customerClose.confirming && (
        <UnsavedChangesDialog onDiscard={customerClose.discard} onKeepEditing={customerClose.keepEditing} />
      )}

      {showNewPerson && (
        <div role="presentation"
          className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => { if (!npBusy) personClose.requestClose(); }}
        >
          <div role="presentation"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88vh] flex flex-col bg-surface rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-apple-gray-200">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-apple-blue-50 text-apple-blue-600 flex items-center justify-center">
                  <Users className="w-4 h-4" />
                </span>
                <h3 className="text-[15px] font-semibold text-apple-gray-900">New Team Member</h3>
              </div>
              <button
                onClick={() => { if (!npBusy) personClose.requestClose(); }}
                aria-label="Close"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-100 hover:text-apple-gray-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Name *</span>
                <input
                  value={np.name}
                  onChange={e => setNp(v => ({ ...v, name: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') createNewPerson(); }}
                  autoFocus
                  placeholder="Full name"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Role</span>
                <BxSelect
                  value={np.roleId}
                  onChange={e => setNp(v => ({ ...v, roleId: e.target.value }))}
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                >
                  <option value="">No role</option>
                  {roles.map(role => (
                    <option key={role.id} value={role.id}>{role.name}</option>
                  ))}
                </BxSelect>
              </label>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" /> Assign to accounts
                </span>
                <div className="max-h-40 overflow-y-auto rounded-lg border border-apple-gray-200 p-1 flex flex-col">
                  {allAccounts.length === 0 ? (
                    <p className="text-[11px] text-apple-gray-400 italic px-1.5 py-1">Loading accounts…</p>
                  ) : allAccounts.map(a => {
                    const checked = npAccountIds.includes(a.id);
                    const isCurrent = a.id === accountId;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => toggleNpAccount(a.id)}
                        className={`flex items-center gap-2 text-left rounded-md px-2 py-1.5 transition-colors ${checked ? 'bg-apple-blue-50' : 'hover:bg-apple-gray-50'}`}
                      >
                        <span className={`w-4 h-4 rounded flex items-center justify-center flex-shrink-0 border ${checked ? 'bg-apple-blue-600 border-apple-blue-600' : 'border-apple-gray-300 bg-surface'}`}>
                          {checked && <Check className="w-3 h-3 text-white" />}
                        </span>
                        <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-apple-gray-300" style={{ backgroundColor: a.color || '#8e8e93' }} />
                        <span className="flex-1 min-w-0 text-[12.5px] text-apple-gray-900 [overflow-wrap:anywhere]">{a.name}</span>
                        {isCurrent && <span className="text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-apple-gray-100 text-apple-gray-600 flex-shrink-0">This note</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
              <button
                onClick={() => { if (!npBusy) setShowNewPerson(false); }}
                className="text-[13px] font-medium rounded-lg px-3.5 py-2 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={createNewPerson}
                disabled={!np.name.trim() || npBusy}
                className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {npBusy ? 'Creating…' : 'Create & assign'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showNewCustomer && (
        <div role="presentation"
          className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => { if (!ncBusy) customerClose.requestClose(); }}
        >
          <div role="presentation"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88vh] flex flex-col bg-surface rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-apple-gray-200">
              <div className="flex items-center gap-2">
                <span className="w-7 h-7 rounded-lg bg-apple-blue-50 text-apple-blue-600 flex items-center justify-center">
                  <Contact className="w-4 h-4" />
                </span>
                <h3 className="text-[15px] font-semibold text-apple-gray-900">New Customer Contact</h3>
              </div>
              <button
                onClick={() => { if (!ncBusy) customerClose.requestClose(); }}
                aria-label="Close"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-100 hover:text-apple-gray-800 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Name *</span>
                <input
                  value={nc.name}
                  onChange={e => setNc(v => ({ ...v, name: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') createNewCustomer(); }}
                  autoFocus
                  placeholder="Full name"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Title / Role</span>
                <input
                  value={nc.title}
                  onChange={e => setNc(v => ({ ...v, title: e.target.value }))}
                  placeholder="e.g. Head of Data, Business Partner"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Email</span>
                  <input
                    value={nc.email}
                    onChange={e => setNc(v => ({ ...v, email: e.target.value }))}
                    placeholder="name@company.com"
                    className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Phone</span>
                  <input
                    value={nc.phone}
                    onChange={e => setNc(v => ({ ...v, phone: e.target.value }))}
                    placeholder="+49 ..."
                    className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Address</span>
                <input
                  value={nc.address}
                  onChange={e => setNc(v => ({ ...v, address: e.target.value }))}
                  placeholder="City / address"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5" /> Assign to accounts
                  <span className="font-normal normal-case text-apple-gray-400">(business partners can belong to several)</span>
                </span>
                <div className="max-h-40 overflow-y-auto rounded-lg border border-apple-gray-200 p-1 flex flex-col">
                  {allAccounts.length === 0 ? (
                    <p className="text-[11px] text-apple-gray-400 italic px-1.5 py-1">Loading accounts…</p>
                  ) : allAccounts.map(a => {
                    const checked = ncAccountIds.includes(a.id);
                    const isCurrent = a.id === accountId;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => toggleNcAccount(a.id)}
                        className={`flex items-center gap-2 text-left rounded-md px-2 py-1.5 transition-colors ${checked ? 'bg-apple-blue-50' : 'hover:bg-apple-gray-50'}`}
                      >
                        <span className={`w-4 h-4 rounded flex items-center justify-center flex-shrink-0 border ${checked ? 'bg-apple-blue-600 border-apple-blue-600' : 'border-apple-gray-300 bg-surface'}`}>
                          {checked && <Check className="w-3 h-3 text-white" />}
                        </span>
                        <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-apple-gray-300" style={{ backgroundColor: a.color || '#8e8e93' }} />
                        <span className="flex-1 min-w-0 text-[12.5px] text-apple-gray-900 [overflow-wrap:anywhere]">{a.name}</span>
                        {isCurrent && <span className="text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-apple-gray-100 text-apple-gray-600 flex-shrink-0">This note</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
              <button
                onClick={() => { if (!ncBusy) setShowNewCustomer(false); }}
                className="text-[13px] font-medium rounded-lg px-3.5 py-2 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={createNewCustomer}
                disabled={!nc.name.trim() || ncBusy}
                className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {ncBusy ? 'Creating…' : 'Create & add'}
              </button>
            </div>
          </div>
        </div>
      )}

      {contactDetails && <ContactDetailsModal contact={contactDetails} onClose={() => setContactDetails(null)} onChanged={reloadNote} />}

      {pickingExtLink && (
        <ExistingLinksModal
          accountId={accountId}
          noteId={note.id}
          onClose={() => setPickingExtLink(false)}
          onAssigned={() => { setAddingExtLink(false); loadExtOpps(); }}
        />
      )}

      {pendingAttachDelete && (
        <ModalDialog
          title="Delete attachment"
          message={`Delete "${pendingAttachDelete.name}"? This also removes its text from AI search.`}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={confirmDeleteAttachment}
          onCancel={() => setPendingAttachDelete(null)}
        />
      )}
    </div>
  );
}
