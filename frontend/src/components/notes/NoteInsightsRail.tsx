/**
 * NoteInsightsRail
 * ================
 *
 * Collapsible right-hand "Insights" rail for the note view. Everything is
 * scoped to the CURRENT note:
 *   1. Action Items   — GET /action-items?note_id=
 *   2. Related Notes  — getNoteLinks(noteId)  (bidirectional + parent)
 *   3. Assigned Team  — note.assigned_persons  (the note's own members only,
 *                       NOT the account's full team)
 *   4. Tags           — note.tags
 *   5. Attachments    — getNoteImages(noteId)  (insertion order)
 *
 * The whole rail collapses to a thin icon strip; each section is an
 * independent accordion. Collapse/section state persists in localStorage
 * (key: "noteInsightsRail"), mirroring the chevron pattern used in
 * AccountsSidebar / NotesListPanel.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ChevronLeft, ChevronRight, ChevronDown, ListChecks, Link2, Users, Tag,
  Image as ImageIcon, ArrowRight, ArrowLeft, CornerLeftUp, Calendar,
  Info, Hash, Plus, X, MapPin, Link as LinkIcon, Check, UserPlus, Trash2,
  Contact, Mail, Phone, Building2, ExternalLink,
  FileText, FileSpreadsheet, File as FileIcon, Download,
} from 'lucide-react';
import type { Note, ActionItem, ActionItemStatus, SalesforceOpportunity, Person, Account, Customer, Role } from '../../types';
import { AttachmentAiBadges, AttachmentAiDot, TranscriptToggle } from './AttachmentAiInfo';
import { getActionItems, createActionItem, updateActionItem } from '../../services/api/action-items.api';
import { getNoteLinks, createNoteLink, deleteNoteLink, type NoteLink } from '../../services/api/note-links.api';
import { getAllAccountNotes, updateNote } from '../../services/api/notes.api';
import { createPerson, getAccountPersons, updatePersonAccounts } from '../../services/api/persons.api';
import { getCustomers, createCustomer, updateCustomerAccounts } from '../../services/api/customers.api';
import { getAccounts } from '../../services/api/accounts.api';
import { getRoles } from '../../services/api/roles.api';
import { getNoteImages, getImageUrl, getDownloadUrl, uploadFile, setImageVectorize, setImageTranscript, deleteImage, getFileText, type NoteImage } from '../../services/api/images.api';
import { getProductHighlights, createProductHighlight, deleteProductHighlight, type ProductHighlight } from '../../services/api/product-highlights.api';
import { getOpportunities, createOpportunity, updateOpportunity, type Opportunity } from '../../services/api/opportunities.api';
import { getLinkIconInfo } from '../../utils/ui';
import { noteIndexLabel } from '../../utils/indexing/indexHealth';
import { useAgentDataChanged } from '../../utils/agent/dataChanged';
import ModalDialog from '../common/ModalDialog';
import { useDialogClose, useEscapeClose } from '../../hooks/useDialogClose';
import UnsavedChangesDialog from '../common/UnsavedChangesDialog';
import BxSelect from '../common/BxSelect';
import { clampRailWidth, RAIL_DEFAULT, RAIL_MAX, RAIL_MIN, readRailWidth, writeRailWidth } from '../../utils/notes/railWidth';

interface NoteInsightsRailProps {
  note: Note;
  onNavigateToActivity?: (activityId: number) => void;
  opportunities?: SalesforceOpportunity[];
  /** Notify the parent that the note changed (assigned team / tags edited here). */
  onNoteUpdate?: (note: Note) => void;
  /** Open an opportunity in the workspace (in place of the note). Without it the opportunity page route is used. */
  onOpenOpportunity?: (id: number) => void;
}

type SectionKey = 'actions' | 'links' | 'extlinks' | 'team' | 'customers' | 'tags' | 'keywords' | 'attachments' | 'details';

interface RailState {
  collapsed: boolean;
  open: Record<SectionKey, boolean>;
}

const LS_KEY = 'noteInsightsRail';
const DEFAULT_STATE: RailState = {
  collapsed: false,
  open: { actions: true, links: true, extlinks: true, team: true, customers: true, tags: true, keywords: true, attachments: true, details: true },
};

const LINK_TYPE_OPTIONS = ['related', 'follows', 'blocks', 'references', 'duplicate'];

function loadState(): RailState {
  try {
    const raw = localStorage.getItem(LS_KEY);
    // First visit on a narrow window: start folded so the note keeps its room (the choice is remembered from then on)
    if (!raw) return typeof window !== 'undefined' && window.innerWidth < 1400 ? { ...DEFAULT_STATE, collapsed: true } : DEFAULT_STATE;
    const parsed = JSON.parse(raw);
    return {
      collapsed: !!parsed.collapsed,
      open: { ...DEFAULT_STATE.open, ...(parsed.open || {}) },
    };
  } catch {
    return DEFAULT_STATE;
  }
}

const STATUS_STYLES: Record<ActionItemStatus, { label: string; cls: string }> = {
  open: { label: 'Open', cls: 'bg-blue-100 text-blue-700' },
  in_progress: { label: 'In progress', cls: 'bg-amber-100 text-amber-700' },
  completed: { label: 'Done', cls: 'bg-green-100 text-green-700' },
  cancelled: { label: 'Cancelled', cls: 'bg-apple-gray-200 text-apple-gray-500' },
};

const LINK_TYPE_STYLES: Record<string, string> = {
  related: 'bg-apple-blue-50 text-apple-blue-700',
  follows: 'bg-green-100 text-green-700',
  blocks: 'bg-red-100 text-red-700',
  references: 'bg-apple-gray-100 text-apple-gray-600',
  duplicate: 'bg-purple-100 text-purple-700',
};

// Note-type taxonomy badge. Derived from note.meeting_type. Colors reuse the
// existing meeting-type tokens (customer -> existing online/onsite hue,
// generic -> neutral gray); partner/internal keep their existing colors.
const NOTE_TYPE_BADGE: Record<string, { label: string; cls: string }> = {
  internal: { label: 'Internal', cls: 'bg-meeting-internal text-white' },
  customer: { label: 'Customer', cls: 'bg-meeting-customer text-white' },
  onsite: { label: 'On-site Customer', cls: 'bg-meeting-onsite text-white' },
  email: { label: 'E-Mail', cls: 'bg-meeting-email text-white' },
  partner: { label: 'Partner', cls: 'bg-meeting-partner text-white' },
  generic: { label: 'Generic', cls: 'bg-meeting-generic text-white' },
};

// Legacy 'online' value (pre-migration) maps to 'customer' for display/color.
function normalizeNoteType(t?: string): string {
  if (t === 'online') return 'customer';
  if (t === 'email') return 'email';
  return t || 'internal';
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase()).join('');
}

function isOverdue(due?: string, status?: ActionItemStatus): boolean {
  if (!due || status === 'completed' || status === 'cancelled') return false;
  const d = new Date(due);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return d < today;
}

function fmtDate(d?: string): string {
  if (!d) return '';
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString(undefined, { day: '2-digit', month: 'short' });
}

// Full, detailed date + time (with seconds) for the Details section.
function fmtDateTime(value?: string): string {
  if (!value) return '';
  const hasTz = /[zZ]|[+-]\d{2}:?\d{2}$/.test(value);
  const normalized = hasTz ? value : `${value.replace(' ', 'T')}Z`;
  const dt = new Date(normalized);
  if (isNaN(dt.getTime())) return value;
  return new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).format(dt);
}

// Human-readable file size.
function fmtSize(bytes?: number): string {
  if (bytes == null || isNaN(bytes)) return '';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

// Pick a lucide file icon based on mime type.
function fileIconFor(mime?: string): typeof FileText {
  const m = (mime || '').toLowerCase();
  if (m.includes('sheet') || m.includes('excel') || m.includes('csv') || m.includes('spreadsheet')) {
    return FileSpreadsheet;
  }
  if (m.includes('pdf') || m.includes('word') || m.includes('document') || m.startsWith('text/')) {
    return FileText;
  }
  return FileIcon;
}

// Tiny hint reflecting the extraction/index status of a file's text.
function extractionHint(status?: string): { label: string; cls: string } | null {
  switch (status) {
    case 'indexed':
    case 'completed':
    case 'done':
      return { label: 'indexed', cls: 'text-green-600' };
    case 'pending':
    case 'processing':
      return { label: 'indexing…', cls: 'text-apple-gray-400' };
    case 'unsupported':
      return { label: 'unsupported', cls: 'text-apple-gray-400' };
    case 'failed':
    case 'error':
      return { label: 'failed', cls: 'text-red-500' };
    default:
      return status ? { label: status, cls: 'text-apple-gray-400' } : null;
  }
}

// Allow-listed upload types (mirrors the backend's accepted set).
const FILE_ACCEPT = [
  'image/*',
  'application/pdf',
  'text/plain', 'text/csv', 'text/markdown', 'text/html',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/vtt', 'application/x-subrip',
  '.pdf', '.txt', '.csv', '.md', '.html', '.htm', '.doc', '.docx', '.xls', '.xlsx',
  '.vtt', '.srt', // Teams / subtitle transcripts
].join(',');

function NoteInsightsRail({ note, onNavigateToActivity, onNoteUpdate, onOpenOpportunity }: NoteInsightsRailProps) {
  const navigate = useNavigate();
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [state, setState] = useState<RailState>(loadState);
  const [railWidth, setRailWidth] = useState<number>(() => readRailWidth(typeof localStorage === 'undefined' ? null : localStorage));
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = railWidth;
    let latest = startW;
    const move = (ev: PointerEvent) => { latest = clampRailWidth(startW + (startX - ev.clientX)); setRailWidth(latest); };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      writeRailWidth(localStorage, latest);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const onResizeKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home') return;
    e.preventDefault();
    const next = e.key === 'Home' ? RAIL_DEFAULT : clampRailWidth(railWidth + (e.key === 'ArrowLeft' ? 16 : -16));
    setRailWidth(next);
    writeRailWidth(localStorage, next);
  };
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [links, setLinks] = useState<NoteLink[]>([]);
  const [images, setImages] = useState<NoteImage[]>([]);
  const [productHighlights, setProductHighlights] = useState<ProductHighlight[]>([]);

  // Attachments upload control
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadBusy, setUploadBusy] = useState(false);
  // Pending delete confirmation: { id, name } or null
  const [pendingAttachDelete, setPendingAttachDelete] = useState<{ id: string; name: string } | null>(null);
  // Attachment preview modal: { file, mode, text?, loading? }
  const [filePreview, setFilePreview] = useState<{ file: NoteImage; mode: 'pdf' | 'text' | 'markdown'; text: string; loading: boolean } | null>(null);

  const openFilePreview = (file: NoteImage) => {
    const name = (file.original_filename || file.filename || '').toLowerCase();
    const mime = (file.mime_type || '').toLowerCase();
    // HTML is never rendered by the API (it is always served as a download); it falls through to the text preview below
    // Image files → full-screen lightbox (reuse existing lightbox state)
    if ((file.kind ?? 'image') === 'image' && mime.startsWith('image/')) {
      setLightbox({ src: getImageUrl(file.id), alt: file.original_filename || file.filename });
      return;
    }
    // PDF → embedded iframe preview
    if (mime.includes('pdf') || name.endsWith('.pdf')) {
      setFilePreview({ file, mode: 'pdf', text: '', loading: false });
      return;
    }
    // Markdown → fetch text, render as formatted HTML
    if (name.endsWith('.md') || mime === 'text/markdown') {
      setFilePreview({ file, mode: 'markdown', text: '', loading: true });
      getFileText(file.id)
        .then(r => setFilePreview(p => (p && p.file.id === file.id ? { ...p, text: r.text || '', loading: false } : p)))
        .catch(() => setFilePreview(p => (p && p.file.id === file.id ? { ...p, text: 'Could not load a preview for this file.', loading: false } : p)));
      return;
    }
    // Everything else → plain text
    setFilePreview({ file, mode: 'text', text: '', loading: true });
    getFileText(file.id)
      .then(r => setFilePreview(p => (p && p.file.id === file.id ? { ...p, text: r.text || '(no readable text in this file)', loading: false } : p)))
      .catch(() => setFilePreview(p => (p && p.file.id === file.id ? { ...p, text: 'Could not load a preview for this file.', loading: false } : p)));
  };
  // Per-attachment in-flight vectorize toggles (id -> busy)
  const [vectorizeBusy, setVectorizeBusy] = useState<Record<string, boolean>>({});

  // Assigned-team add picker (account persons grouped by role)
  const [addingTeam, setAddingTeam] = useState(false);
  const [accountPersons, setAccountPersons] = useState<Person[]>([]);
  const [accountPersonIds, setAccountPersonIds] = useState<Set<number>>(new Set());
  const [teamQuery, setTeamQuery] = useState('');
  const [teamBusy, setTeamBusy] = useState(false);
  const [showNewPerson, setShowNewPerson] = useState(false);
  const [np, setNp] = useState({ name: '', roleId: '' });
  const [npAccountIds, setNpAccountIds] = useState<number[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [npBusy, setNpBusy] = useState(false);

  // Tags add input
  const [addingTag, setAddingTag] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [tagBusy, setTagBusy] = useState(false);

  // Keywords add input
  const [addingKeyword, setAddingKeyword] = useState(false);
  const [newKeyword, setNewKeyword] = useState('');
  const [newKeywordCompetitor, setNewKeywordCompetitor] = useState(false);
  const [keywordBusy, setKeywordBusy] = useState(false);

  // Customer contacts: inline link-picker + "new customer" popup
  const [addingCustomer, setAddingCustomer] = useState(false);
  const [accountCustomers, setAccountCustomers] = useState<Customer[]>([]);
  const [accountCustomerIds, setAccountCustomerIds] = useState<Set<number>>(new Set());
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerBusy, setCustomerBusy] = useState(false);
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

  // Related-notes add picker
  const [adding, setAdding] = useState(false);
  const [accountNotes, setAccountNotes] = useState<Note[]>([]);
  const [pickTarget, setPickTarget] = useState<number | ''>('');
  const [pickType, setPickType] = useState('related');

  // Action-items add/link picker
  const [addingAI, setAddingAI] = useState(false);
  const [newAITitle, setNewAITitle] = useState('');
  const [linkAIId, setLinkAIId] = useState<number | ''>('');
  const [accountActionItems, setAccountActionItems] = useState<ActionItem[]>([]);

  // External links (Salesforce opportunities + other links) for THIS note
  const [extOpps, setExtOpps] = useState<Opportunity[]>([]);
  const [addingLink, setAddingLink] = useState(false);
  const [newLinkTitle, setNewLinkTitle] = useState('');
  const [newLinkUrl, setNewLinkUrl] = useState('');
  // Link-existing picker (account links/opportunities not yet on this note)
  const [accountOpps, setAccountOpps] = useState<Opportunity[]>([]);
  const [linkExistingId, setLinkExistingId] = useState<string>('');

  const loadExtOpps = () => {
    if (!note?.account_id) return;
    getOpportunities({ account_id: note.account_id })
      .then(d => {
        setAccountOpps(d);
        setExtOpps(d.filter(o => (o.note_ids ?? []).includes(note.id)));
      })
      .catch(() => {});
  };

  const loadLinks = () => {
    if (!note?.id) return;
    getNoteLinks(note.id).then(setLinks).catch(() => {});
  };

  const loadActionItems = () => {
    if (!note?.id) return;
    getActionItems({ note_id: note.id, limit: 100 }).then(setActionItems).catch(() => {});
  };

  useAgentDataChanged((change) => {
    if (!note || (change.accountIds.length && !change.accountIds.includes(note.account_id) && !change.noteIds.includes(note.id))) return;
    if (change.kinds.includes('note')) loadLinks();
    if (change.kinds.includes('activity')) loadActionItems();
    if (change.kinds.includes('opportunity')) loadExtOpps();
  });

  // an activity drafted from this note was saved → refresh the Action Items box
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent).detail?.noteId === note?.id) loadActionItems(); };
    window.addEventListener('note-activity-created', on);
    return () => window.removeEventListener('note-activity-created', on);
  }, [note?.id]);

  const loadImages = () => {
    if (!note?.id) return;
    getNoteImages(note.id).then(setImages).catch(() => {});
  };

  // Refresh attachments live when they're changed elsewhere (e.g. the note
  // editor uploads/deletes/vectorizes a file) — no manual refresh needed.
  useEffect(() => {
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (note?.id && detail?.noteId === note.id) loadImages();
    };
    window.addEventListener('note-attachments-changed', onChanged);
    return () => window.removeEventListener('note-attachments-changed', onChanged);
  }, [note?.id]);

  // Auto-vectorize text-heavy formats that benefit from embedding.
  const shouldAutoVectorize = (file: File): boolean => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    return ['md', 'html', 'htm', 'txt', 'csv', 'vtt', 'srt', 'json'].includes(ext);
  };

  // Upload a generic file attachment (auto-vectorize text-heavy types), then reload.
  const handleUploadFile = async (file: File) => {
    if (!note?.id || uploadBusy) return;
    setUploadBusy(true);
    try {
      await uploadFile(file, note.id, shouldAutoVectorize(file));
      loadImages();
    } catch (err) {
      console.error('File upload failed', err);
      alert(`Upload failed: ${file.name}. Check the file type is allowed.`);
    } finally {
      setUploadBusy(false);
    }
  };

  const onFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-picking the same file
    if (file) void handleUploadFile(file);
  };

  // Toggle a file's "add text to AI search" flag.
  const handleToggleTranscript = async (id: string, transcript: boolean) => {
    if (vectorizeBusy[id]) return;
    setVectorizeBusy(b => ({ ...b, [id]: true }));
    try {
      const updated = await setImageTranscript(id, transcript);
      setImages(list => list.map(im => (im.id === id ? { ...im, ...updated } : im)));
    } catch { /* keep previous state */ } finally {
      setVectorizeBusy(b => ({ ...b, [id]: false }));
    }
  };

  const handleToggleVectorize = async (id: string, vectorize: boolean) => {
    if (vectorizeBusy[id]) return;
    setVectorizeBusy(b => ({ ...b, [id]: true }));
    // Optimistic update so the checkbox reflects immediately.
    setImages(list => list.map(im => (im.id === id ? { ...im, vectorize } : im)));
    try {
      const updated = await setImageVectorize(id, vectorize);
      setImages(list => list.map(im => (im.id === id ? { ...im, ...updated } : im)));
    } catch {
      // revert on failure
      setImages(list => list.map(im => (im.id === id ? { ...im, vectorize: !vectorize } : im)));
    } finally {
      setVectorizeBusy(b => ({ ...b, [id]: false }));
    }
  };

  // Delete an attachment (backend also drops its text from the note's
  // embeddings when it was vectorized).
  const handleDeleteAttachment = (id: string, name: string) => {
    setPendingAttachDelete({ id, name });
  };

  const confirmDeleteAttachment = async () => {
    if (!pendingAttachDelete) return;
    const { id } = pendingAttachDelete;
    setPendingAttachDelete(null);
    setImages(list => list.filter(im => im.id !== id)); // optimistic
    try {
      await deleteImage(id);
    } catch (err) {
      console.error('Delete attachment failed', err);
      loadImages(); // restore on failure
    }
  };

  // Persist UI state
  useEffect(() => {
    try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* ignore */ }
  }, [state]);

  // Close the attachment lightbox or file preview on Escape (shared Esc stack)
  useEscapeClose(() => { setLightbox(null); setFilePreview(null); }, !!lightbox || !!filePreview);

  // Jump to a related note (assumes same account as the current note).
  const goToNote = (targetNoteId: number) => {
    navigate(`/?account=${note.account_id}&note=${targetNoteId}`);
  };

  // Note-scoped data
  useEffect(() => {
    let active = true;
    setActionItems([]); setLinks([]); setImages([]); setProductHighlights([]); setExtOpps([]);
    setUploadBusy(false); setVectorizeBusy({});
    setAdding(false); setAccountNotes([]); setPickTarget(''); setPickType('related');
    setAddingAI(false); setNewAITitle(''); setLinkAIId(''); setAccountActionItems([]);
    setAddingLink(false); setNewLinkTitle(''); setNewLinkUrl(''); setAccountOpps([]); setLinkExistingId('');
    setAddingTeam(false); setAccountPersons([]); setTeamQuery('');
    setAddingTag(false); setNewTag('');
    setAddingKeyword(false); setNewKeyword(''); setNewKeywordCompetitor(false);
    setAddingCustomer(false); setAccountCustomers([]); setCustomerQuery('');
    setShowNewCustomer(false); setNcAccountIds([]);
    if (!note?.id) return;
    getActionItems({ note_id: note.id, limit: 100 }).then(d => { if (active) setActionItems(d); }).catch(() => {});
    getNoteLinks(note.id).then(d => { if (active) setLinks(d); }).catch(() => {});
    getNoteImages(note.id).then(d => { if (active) setImages(d); }).catch(() => {});
    getProductHighlights().then(d => { if (active) setProductHighlights(d); }).catch(() => {});
    if (note.account_id) {
      getOpportunities({ account_id: note.account_id })
        .then(d => { if (active) { setAccountOpps(d); setExtOpps(d.filter(o => (o.note_ids ?? []).includes(note.id))); } })
        .catch(() => {});
    }
    return () => { active = false; };
  }, [note?.id]);

  // Lazily load account notes when the add-picker opens
  useEffect(() => {
    if (!adding || !note?.account_id || accountNotes.length > 0) return;
    let active = true;
    getAllAccountNotes(note.account_id)
      .then(d => { if (active) setAccountNotes(d.filter(n => n.id !== note.id)); })
      .catch(() => {});
    return () => { active = false; };
  }, [adding, note?.account_id, note?.id, accountNotes.length]);

  const handleAddLink = async () => {
    if (!pickTarget) return;
    try {
      await createNoteLink(note.id, { target_note_id: pickTarget, link_type: pickType });
      setAdding(false); setPickTarget(''); setPickType('related');
      loadLinks();
    } catch { /* ignore */ }
  };

  const handleDeleteLink = async (linkId: number) => {
    try {
      await deleteNoteLink(linkId);
      loadLinks();
    } catch { /* ignore */ }
  };

  // Lazily load the account's action items (not already on this note) for linking.
  useEffect(() => {
    if (!addingAI || !note?.account_id || accountActionItems.length > 0) return;
    let active = true;
    getActionItems({ account_id: note.account_id, limit: 200 })
      .then(d => { if (active) setAccountActionItems(d.filter(a => !(a.note_ids ?? []).includes(note.id))); })
      .catch(() => {});
    return () => { active = false; };
  }, [addingAI, note?.account_id, note?.id, accountActionItems.length]);

  const handleCreateAI = async () => {
    const title = newAITitle.trim();
    if (!title) return;
    try {
      await createActionItem({ account_id: note.account_id, title, status: 'open', note_ids: [note.id] });
      setNewAITitle(''); setAddingAI(false); setAccountActionItems([]);
      loadActionItems();
    } catch { /* ignore */ }
  };

  const handleLinkAI = async () => {
    if (!linkAIId) return;
    const item = accountActionItems.find(a => a.id === linkAIId);
    const noteIds = Array.from(new Set([...(item?.note_ids ?? []), note.id]));
    try {
      await updateActionItem(Number(linkAIId), { note_ids: noteIds });
      setLinkAIId(''); setAddingAI(false); setAccountActionItems([]);
      loadActionItems();
    } catch { /* ignore */ }
  };

  // Remove an action item FROM this note (unlink, does not delete the activity).
  const handleRemoveAIFromNote = async (item: ActionItem) => {
    const noteIds = (item.note_ids ?? []).filter(n => n !== note.id);
    try {
      await updateActionItem(item.id, { note_ids: noteIds });
      loadActionItems();
    } catch { /* ignore */ }
  };

  // Lazily load the account's persons when the team picker opens.
  useEffect(() => {
    setAccountPersons([]);
    setAccountPersonIds(new Set());
  }, [note?.account_id]);

  useEffect(() => {
    if (!addingTeam || !note?.account_id || accountPersons.length > 0) return;
    let active = true;
    getAccountPersons(note.account_id)
      .then((accountScoped) => {
        if (!active) return;
        const scopedIds = new Set(accountScoped.map(p => p.id));
        setAccountPersonIds(scopedIds);
        setAccountPersons(accountScoped);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [addingTeam, note?.account_id, accountPersons.length]);

  // Lazily load the account's customers when the link-picker opens.
  useEffect(() => {
    setAccountCustomers([]);
    setAccountCustomerIds(new Set());
  }, [note?.account_id]);

  useEffect(() => {
    if (!addingCustomer || !note?.account_id || accountCustomers.length > 0) return;
    let active = true;
    getCustomers({ account_id: note.account_id, limit: 500 })
      .then((accountScoped) => {
        if (!active) return;
        const scopedIds = new Set(accountScoped.map(c => c.id));
        setAccountCustomerIds(scopedIds);
        setAccountCustomers(accountScoped);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [addingCustomer, note?.account_id, accountCustomers.length]);

  // Load all accounts for the multi-account selector in the "new customer" popup.
  useEffect(() => {
    if ((!showNewCustomer && !showNewPerson) || allAccounts.length > 0) return;
    let active = true;
    getAccounts({ limit: 500 })
      .then(d => { if (active) setAllAccounts(d); })
      .catch(() => {});
    return () => { active = false; };
  }, [showNewCustomer, showNewPerson, allAccounts.length]);

  // Load roles for the new-person popup.
  useEffect(() => {
    if (!showNewPerson || roles.length > 0) return;
    let active = true;
    getRoles()
      .then(d => { if (active) setRoles(d); })
      .catch(() => {});
    return () => { active = false; };
  }, [showNewPerson, roles.length]);

  const team = note.assigned_persons ?? [];
  const customers = note.assigned_customers ?? [];
  const tags = note.tags ?? [];

  // ---- Assigned-team add/remove (persisted via updateNote.assigned_person_ids) ----
  const assignedIds = useMemo(() => new Set(team.map(p => p.id)), [team]);

  const persistTeam = async (ids: number[]) => {
    setTeamBusy(true);
    try {
      const updated = await updateNote(note.id, { assigned_person_ids: ids });
      onNoteUpdate?.(updated);
    } catch { /* ignore */ } finally { setTeamBusy(false); }
  };

  const handleAssignPerson = (personId: number) => {
    if (assignedIds.has(personId)) return;
    persistTeam([...team.map(p => p.id), personId]);
  };

  const handleUnassignPerson = (personId: number) => {
    persistTeam(team.map(p => p.id).filter(id => id !== personId));
  };

  const openNewPerson = () => {
    setNp({ name: teamQuery.trim(), roleId: '' });
    setNpAccountIds(note?.account_id ? [note.account_id] : []);
    setShowNewPerson(true);
  };

  const toggleNpAccount = (id: number) =>
    setNpAccountIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  const handleCreatePerson = async () => {
    const name = np.name.trim();
    if (!name || npBusy) return;
    setNpBusy(true);
    try {
      const roleId = np.roleId ? Number(np.roleId) : undefined;
      const created = await createPerson({ name, role_id: roleId });
      if (npAccountIds.length) await updatePersonAccounts(created.id, npAccountIds);
      const updated = await updateNote(note.id, {
        assigned_person_ids: Array.from(new Set([...team.map(p => p.id), created.id])),
      });
      onNoteUpdate?.(updated);
      setShowNewPerson(false);
      setAddingTeam(false);
      setTeamQuery('');
      setAccountPersons([]);
      setAccountPersonIds(new Set());
    } catch { /* ignore */ } finally { setNpBusy(false); }
  };

  // People not yet on the note, account-team entries first, filtered by the search box.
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

  // Group the candidate persons by their role (e.g. internal sellers,
  // customers, business partners — whatever roles exist on the account).
  const teamCandidateGroups = useMemo(() => {
    const groups = new Map<string, Person[]>();
    for (const p of teamCandidates) {
      const key = p.role?.name || p.role_type || 'Other';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(p);
    }
    return Array.from(groups.entries());
  }, [teamCandidates]);

  // ---- Tags add/remove (persisted via updateNote.tags) ----
  const persistTags = async (next: string[]) => {
    setTagBusy(true);
    try {
      const updated = await updateNote(note.id, { tags: next });
      onNoteUpdate?.(updated);
    } catch { /* ignore */ } finally { setTagBusy(false); }
  };

  const handleAddTag = (raw: string) => {
    const t = raw.trim();
    if (!t) return;
    const existing = note.tags ?? [];
    if (existing.some(x => x.toLowerCase() === t.toLowerCase())) { setNewTag(''); return; }
    persistTags([...existing, t]);
    setNewTag('');
  };

  const handleRemoveTag = (tag: string) => {
    persistTags((note.tags ?? []).filter(t => t !== tag));
  };

  // ---- Keywords add/remove + promote-to-tag ----
  // Keywords come from the global product-highlight dictionary; a keyword is
  // shown when its name appears in the note. Adding creates a dictionary entry,
  // removing deletes it, and "+" copies it into the note's tags (it stays a
  // keyword as long as it still matches the note content).
  const refreshHighlights = () => {
    getProductHighlights().then(setProductHighlights).catch(() => {});
  };

  const handleAddKeyword = async () => {
    const name = newKeyword.trim();
    if (!name || keywordBusy) return;
    setKeywordBusy(true);
    try {
      await createProductHighlight(name, newKeywordCompetitor);
      setNewKeyword(''); setNewKeywordCompetitor(false); setAddingKeyword(false);
      refreshHighlights();
    } catch { /* ignore */ } finally { setKeywordBusy(false); }
  };

  // NOTE: this deletes the keyword from the GLOBAL product-highlight dictionary
  // (it disappears from every note), unlike the note-scoped removes elsewhere —
  // hence the confirm + distinct trash affordance in the UI.
  const handleRemoveKeyword = async (id: number, name: string) => {
    if (keywordBusy) return;
    if (!window.confirm(`Delete the keyword "${name}" from the product dictionary?\n\nThis removes it from every note, not just this one.`)) return;
    setKeywordBusy(true);
    try {
      await deleteProductHighlight(id);
      refreshHighlights();
    } catch { /* ignore */ } finally { setKeywordBusy(false); }
  };

  const handlePromoteKeyword = (name: string) => {
    const existing = note.tags ?? [];
    if (existing.some(x => x.toLowerCase() === name.toLowerCase())) return;
    persistTags([...existing, name]);
  };

  // ---- Customer contacts: link existing / unlink / create-new ----
  const customerIds = useMemo(() => new Set(customers.map(c => c.id)), [customers]);

  const persistCustomers = async (ids: number[]) => {
    setCustomerBusy(true);
    try {
      const updated = await updateNote(note.id, { customer_ids: ids });
      onNoteUpdate?.(updated);
    } catch { /* ignore */ } finally { setCustomerBusy(false); }
  };

  const handleAssignCustomer = (id: number) => {
    if (customerIds.has(id)) return;
    persistCustomers([...customers.map(c => c.id), id]);
  };

  const handleUnassignCustomer = (id: number) => {
    persistCustomers(customers.map(c => c.id).filter(x => x !== id));
  };

  // Customer contacts not already on this note, account-linked entries first.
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

  const openNewCustomer = () => {
    setNc({ name: customerQuery.trim(), title: '', email: '', phone: '', address: '' });
    setNcAccountIds(note?.account_id ? [note.account_id] : []);
    setShowNewCustomer(true);
  };

  const toggleNcAccount = (id: number) =>
    setNcAccountIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);

  // Create a brand-new customer, assign it to the picked accounts (current
  // account always included) and to this note in one go.
  const handleCreateCustomer = async () => {
    const name = nc.name.trim();
    if (!name || ncBusy) return;
    setNcBusy(true);
    try {
      const created = await createCustomer({
        name,
        title: nc.title.trim() || undefined,
        email: nc.email.trim() || undefined,
        phone: nc.phone.trim() || undefined,
        address: nc.address.trim() || undefined,
      });
      const accIds = Array.from(new Set([
        ...ncAccountIds,
        ...(note?.account_id ? [note.account_id] : []),
      ]));
      if (accIds.length) await updateCustomerAccounts(created.id, accIds);
      const updated = await updateNote(note.id, { customer_ids: [...customers.map(c => c.id), created.id] });
      onNoteUpdate?.(updated);
      setShowNewCustomer(false);
      setAddingCustomer(false);
      setAccountCustomers([]); // force reload of the account list next open
    } catch { /* ignore */ } finally { setNcBusy(false); }
  };

  const doneCount = useMemo(
    () => actionItems.filter(a => a.status === 'completed').length,
    [actionItems]
  );

  // Keyword chips: case-insensitive substring match of product highlights
  // against the note title + content.
  const matchedProducts = useMemo(() => {
    const haystack = ((note.title || '') + ' ' + (note.content || '')).toLowerCase();
    return productHighlights.filter(p =>
      haystack.indexOf((p.product_name || '').toLowerCase()) !== -1
    );
  }, [productHighlights, note.title, note.content]);

  // External links for THIS note (fetched, carry composite id for remove),
  // split into Salesforce OI links + other links.
  const oiLinks = useMemo(() => extOpps.filter(o => o.is_salesforce), [extOpps]);
  const otherLinks = useMemo(() => extOpps.filter(o => !o.is_salesforce), [extOpps]);
  const extLinksTotal = extOpps.length;

  const handleAddExtLink = async () => {
    const title = newLinkTitle.trim();
    const link = newLinkUrl.trim();
    if (!title || !link) return;
    try {
      await createOpportunity({ title, link, account_id: note.account_id, note_ids: [note.id] });
      setNewLinkTitle(''); setNewLinkUrl(''); setAddingLink(false);
      loadExtOpps();
    } catch { /* ignore */ }
  };

  // Link an EXISTING account link/opportunity to this note.
  const linkableOpps = useMemo(
    () => accountOpps.filter(o => !(o.note_ids ?? []).includes(note.id)),
    [accountOpps, note.id]
  );

  const handleLinkExisting = async () => {
    if (!linkExistingId) return;
    const opp = accountOpps.find(o => String(o.id) === linkExistingId);
    if (!opp) return;
    const noteIds = Array.from(new Set([...(opp.note_ids ?? []), note.id]));
    try {
      await updateOpportunity(opp.id, { note_ids: noteIds });
      setLinkExistingId(''); setAddingLink(false);
      loadExtOpps();
    } catch { /* ignore */ }
  };

  // Remove a link FROM this note (unlink; the account-level link itself stays).
  const handleRemoveExtLink = async (o: Opportunity) => {
    const noteIds = (o.note_ids ?? []).filter(n => n !== note.id);
    try {
      await updateOpportunity(o.id, { note_ids: noteIds });
      loadExtOpps();
    } catch { /* ignore */ }
  };

  const toggleRail = () => setState(s => ({ ...s, collapsed: !s.collapsed }));
  const expandRail = () => setState(s => ({ ...s, collapsed: false }));
  const toggleSec = (key: SectionKey) =>
    setState(s => ({ ...s, open: { ...s.open, [key]: !s.open[key] } }));

  // ---- collapsed strip ----
  if (state.collapsed) {
    const stripBtn = (Icon: typeof ListChecks, label: string, count: number) => (
      <button
        onClick={expandRail}
        title={label}
        aria-label={`Expand insights – ${label}`}
        className="relative w-9 h-9 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-200 hover:text-apple-gray-800 transition-colors"
      >
        <Icon className="w-[18px] h-[18px]" />
        {count > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-apple-blue-600 text-white text-[9px] font-bold flex items-center justify-center">
            {count}
          </span>
        )}
      </button>
    );
    return (
      <div className="w-12 flex-shrink-0 border-l border-apple-gray-200 bg-apple-gray-50 flex flex-col items-center">
        <button
          onClick={toggleRail}
          aria-label="Expand insights panel"
          title="Expand insights"
          className="w-12 h-11 flex items-center justify-center text-apple-gray-500 hover:text-apple-gray-800 border-b border-apple-gray-200"
        >
          <ChevronLeft className="w-[18px] h-[18px]" />
        </button>
        <div className="flex flex-col items-center gap-1.5 pt-2.5">
          {stripBtn(ListChecks, 'Action Items', actionItems.length)}
          {stripBtn(Link2, 'Related Notes', links.length)}
          {stripBtn(Users, 'Assigned Team', team.length)}
          {stripBtn(Contact, 'Customer Contacts', customers.length)}
          {stripBtn(Tag, 'Tags', tags.length)}
          {stripBtn(ImageIcon, 'Attachments', images.length)}
        </div>
      </div>
    );
  }

  // ---- expanded rail ----
  const SectionHeader = ({ icon, title, count, k, accent }: {
    icon: React.ReactNode; title: string; count?: number; k: SectionKey; accent?: boolean;
  }) => (
    <button
      onClick={() => toggleSec(k)}
      className="w-full flex items-center gap-2 px-3 py-2.5 text-[11px] font-bold uppercase tracking-wide text-apple-gray-700 hover:bg-apple-gray-50 transition-colors"
    >
      <span className={accent ? 'text-apple-blue-600' : 'text-apple-gray-500'}>{icon}</span>
      {title}
      {count !== undefined && (
        <span className="ml-auto bg-apple-gray-100 text-apple-gray-600 text-[10px] font-bold rounded-full px-1.5 py-px tracking-normal">{count}</span>
      )}
      <ChevronDown className={`w-3.5 h-3.5 text-apple-gray-400 transition-transform ${count === undefined ? 'ml-auto' : ''} ${state.open[k] ? '' : '-rotate-90'}`} />
    </button>
  );

  // flex-shrink-0 is critical: the scroll container below is `flex flex-col`,
  // so without it the section cards would compress to fit the viewport and—
  // because each card is overflow-hidden—clip their own content instead of
  // letting the panel scroll. shrink-0 keeps every box at its full content
  // height and lets the parent scroll.
  const card = (accent: boolean) =>
    `bg-surface border rounded-lg overflow-hidden flex-shrink-0 ${accent ? 'border-apple-blue-200 shadow-[0_0_0_1px_#d8e4ff,0_1px_3px_rgba(0,0,0,0.08)]' : 'border-apple-gray-200 shadow-sm'}`;

  return (
    <div className="note-rail relative flex-shrink-0 h-full border-l border-apple-gray-200 bg-apple-gray-50 flex flex-col overflow-hidden" style={{ width: railWidth }}>
      <div
        className="note-rail-grip"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the insights column (arrow keys, Home resets)"
        aria-valuemin={RAIL_MIN}
        aria-valuemax={RAIL_MAX}
        aria-valuenow={railWidth}
        tabIndex={0}
        title="Drag to resize"
        onPointerDown={startResize}
        onKeyDown={onResizeKey}
        onDoubleClick={() => { setRailWidth(RAIL_DEFAULT); writeRailWidth(localStorage, RAIL_DEFAULT); }}
      />
      {/* rail header */}
      <div className="h-11 flex-shrink-0 flex items-center justify-between pl-3.5 pr-2 border-b border-apple-gray-200">
        <span className="text-[11px] font-bold uppercase tracking-wider text-apple-gray-600 flex items-center gap-1.5">
          <ListChecks className="w-3.5 h-3.5" /> Insights
        </span>
        <button
          onClick={toggleRail}
          aria-label="Collapse insights panel"
          title="Collapse insights"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-apple-gray-500 hover:bg-apple-gray-200 hover:text-apple-gray-800 transition-colors"
        >
          <ChevronRight className="w-[18px] h-[18px]" />
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2.5 flex flex-col gap-2.5">

        {/* 0. NOTE-TYPE BADGE */}
        {(() => {
          const badge = NOTE_TYPE_BADGE[normalizeNoteType(note.meeting_type)] ?? NOTE_TYPE_BADGE.internal;
          return (
            <div
              className={`flex-shrink-0 flex items-center justify-center text-[12px] font-bold uppercase tracking-wider rounded-lg py-2 ${badge.cls}`}
              title={`Note type: ${badge.label}`}
            >
              {badge.label}
            </div>
          );
        })()}

        {/* 1. ACTION ITEMS */}
        <section className={card(true)}>
          <SectionHeader k="actions" accent icon={<ListChecks className="w-3.5 h-3.5" />}
            title="Action Items" count={actionItems.length} />
          {state.open.actions && (
            <div className="px-3 pb-3 pt-0.5">
              {/* Add control: create new OR link existing */}
              <div className="flex items-center justify-end pb-1">
                <button
                  onClick={() => setAddingAI(a => !a)}
                  title="Add action item"
                  className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>
              {addingAI && (
                <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
                  <div className="flex items-center gap-1.5">
                    <input
                      value={newAITitle}
                      onChange={e => setNewAITitle(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') handleCreateAI(); }}
                      placeholder="New action item…"
                      className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                    />
                    <button
                      onClick={handleCreateAI}
                      disabled={!newAITitle.trim()}
                      className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      Create
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <BxSelect
                      value={linkAIId}
                      onChange={e => setLinkAIId(e.target.value ? Number(e.target.value) : '')}
                      className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                    >
                      <option value="">Link existing…</option>
                      {accountActionItems.map(a => (<option key={a.id} value={a.id}>{a.title}</option>))}
                    </BxSelect>
                    <button
                      onClick={handleLinkAI}
                      disabled={!linkAIId}
                      className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-gray-200 text-apple-gray-800 hover:bg-apple-gray-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      Link
                    </button>
                  </div>
                </div>
              )}
              {actionItems.length === 0 ? (
                <p className="text-xs text-apple-gray-400 italic">No action items</p>
              ) : (
                <>
                  <div className="h-1.5 rounded-full bg-apple-gray-200 overflow-hidden mb-2.5">
                    <div className="h-full bg-green-500 rounded-full" style={{ width: `${(doneCount / actionItems.length) * 100}%` }} />
                  </div>
                  <div className="text-[10px] text-apple-gray-500 mb-2">{doneCount} / {actionItems.length} done</div>
                  <div className="space-y-2">
                    {actionItems.map(item => {
                      const st = STATUS_STYLES[item.status] ?? STATUS_STYLES.open;
                      const over = isOverdue(item.due_date, item.status);
                      const done = item.status === 'completed';
                      return (
                        <div
                          key={item.id}
                          onClick={() => onNavigateToActivity?.(item.id)}
                          title="Open in Activities"
                          className="border border-apple-gray-200 rounded-lg p-2.5 cursor-pointer hover:bg-apple-gray-50 transition-colors"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`inline-block text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded-full ${st.cls}`}>{st.label}</span>
                            <button
                              onClick={(e) => { e.stopPropagation(); handleRemoveAIFromNote(item); }}
                              title="Remove from this note"
                              className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                          <div className={`text-[13px] font-medium mt-1.5 mb-1.5 leading-snug ${done ? 'text-apple-gray-400 line-through' : 'text-apple-gray-900'}`}>{item.title}</div>
                          <div className="flex items-start justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                              {(item.assigned_persons ?? []).map(p => (
                                <span key={p.id} title={p.name}
                                  className="w-5 h-5 rounded-full bg-apple-blue-50 text-apple-blue-700 text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                                  {initials(p.name)}
                                </span>
                              ))}
                              {(item.assigned_persons?.length ?? 0) > 0 && (
                                <span className="text-[11px] text-apple-gray-600 break-words">{item.assigned_persons!.map(p => p.name).join(', ')}</span>
                              )}
                            </div>
                            {item.due_date && (
                              <span className={`text-[11px] flex items-center gap-1 flex-shrink-0 ${over ? 'text-red-600 font-medium' : 'text-apple-gray-500'}`}>
                                <Calendar className="w-3 h-3" />{over ? 'Overdue · ' : ''}{fmtDate(item.due_date)}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </section>

        {/* 2. RELATED NOTES / LINKS */}
        <section className={card(true)}>
          <SectionHeader k="links" accent icon={<Link2 className="w-3.5 h-3.5" />}
            title="Related Notes" count={links.length + (note.parent_note ? 1 : 0)} />
          {state.open.links && (
            <div className="px-1.5 pb-2 pt-0.5">
              <div className="flex items-center justify-end px-1.5 pb-1">
                <button
                  onClick={() => setAdding(a => !a)}
                  title="Add related note"
                  className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>

              {adding && (
                <div className="flex flex-col gap-1.5 p-2 mb-1.5 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
                  <BxSelect
                    value={pickTarget}
                    onChange={e => setPickTarget(e.target.value ? Number(e.target.value) : '')}
                    className="w-full text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                  >
                    <option value="">Select a note…</option>
                    {accountNotes.map(n => (
                      <option key={n.id} value={n.id}>{n.title}</option>
                    ))}
                  </BxSelect>
                  <div className="flex items-center gap-1.5">
                    <BxSelect
                      value={pickType}
                      onChange={e => setPickType(e.target.value)}
                      className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800 capitalize"
                    >
                      {LINK_TYPE_OPTIONS.map(t => (
                        <option key={t} value={t}>{t}</option>
                      ))}
                    </BxSelect>
                    <button
                      onClick={handleAddLink}
                      disabled={!pickTarget}
                      className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      Link
                    </button>
                  </div>
                </div>
              )}

              {links.length === 0 && !note.parent_note ? (
                <p className="text-xs text-apple-gray-400 italic px-1.5 py-1">No related notes</p>
              ) : (
                <>
                  {note.parent_note && (
                    <div
                      onClick={() => goToNote(note.parent_note!.id)}
                      title={`Open: ${note.parent_note.title}`}
                      className="flex items-center gap-2 p-2 rounded-lg hover:bg-apple-blue-50 cursor-pointer"
                    >
                      <CornerLeftUp className="w-3.5 h-3.5 text-apple-gray-400 flex-shrink-0" />
                      <span className="text-[13px] text-apple-gray-800 hover:text-apple-blue-700 leading-snug flex-1 min-w-0 [overflow-wrap:anywhere]">{note.parent_note.title}</span>
                      <span className="text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-apple-gray-100 text-apple-gray-600 flex-shrink-0">Parent</span>
                    </div>
                  )}
                  {links.map(link => {
                    const outgoing = link.source_note_id === note.id;
                    const otherTitle = outgoing ? link.target_note_title : link.source_note_title;
                    const otherId = outgoing ? link.target_note_id : link.source_note_id;
                    const cls = LINK_TYPE_STYLES[link.link_type] ?? LINK_TYPE_STYLES.references;
                    return (
                      <div key={link.id} className="group flex items-center gap-2 p-2 rounded-lg hover:bg-apple-blue-50">
                        {outgoing
                          ? <ArrowRight className="w-3.5 h-3.5 text-apple-gray-400 flex-shrink-0" />
                          : <ArrowLeft className="w-3.5 h-3.5 text-apple-gray-400 flex-shrink-0" />}
                        <button
                          onClick={() => goToNote(otherId)}
                          title={`Open: ${otherTitle}`}
                          className="text-[13px] text-apple-gray-800 hover:text-apple-blue-700 hover:underline text-left leading-snug flex-1 min-w-0 [overflow-wrap:anywhere]"
                        >
                          {otherTitle}
                        </button>
                        <span className={`text-[9.5px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded flex-shrink-0 capitalize ${cls}`}>{link.link_type}</span>
                        <button
                          onClick={() => handleDeleteLink(link.id)}
                          title="Remove link"
                          className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          )}
        </section>

        {/* 3. ASSIGNED TEAM (note-scoped, editable) */}
        <section className={card(false)}>
          <SectionHeader k="team" icon={<Users className="w-3.5 h-3.5" />}
            title="Assigned Team" count={team.length} />
          {state.open.team && (
            <div className="px-3 pb-2.5 pt-0.5">
              {/* Add control */}
              <div className="flex items-center justify-end pb-1">
                <button
                  onClick={() => setAddingTeam(a => !a)}
                  title="Assign a person to this note"
                  className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                >
                  <UserPlus className="w-3 h-3" /> Add
                </button>
              </div>

              {addingTeam && (
                <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
                  <div className="flex items-center gap-1.5">
                    <input
                      value={teamQuery}
                      onChange={e => setTeamQuery(e.target.value)}
                      placeholder="Search people…"
                      className="flex-1 min-w-0 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                    />
                    <button
                      onClick={openNewPerson}
                      title={teamQuery.trim() ? `Create ${teamQuery.trim()}` : 'Create a new person'}
                      className="flex items-center gap-1 flex-shrink-0 text-[12px] font-medium rounded px-2 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 transition-colors"
                    >
                      <Plus className="w-3 h-3" /> New
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto flex flex-col gap-1.5">
                    {teamCandidateGroups.length === 0 ? (
                      <div className="px-1 py-0.5">
                        <p className="text-[11px] text-apple-gray-400 italic">
                          {accountPersons.length === 0 ? 'Loading…' : 'No matching people'}
                        </p>
                        {accountPersons.length > 0 && teamQuery.trim() && (
                          <button
                            onClick={openNewPerson}
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-700 hover:text-apple-blue-800"
                          >
                            <Plus className="w-3 h-3" />
                            Create "{teamQuery.trim()}"
                          </button>
                        )}
                      </div>
                    ) : teamCandidateGroups.map(([role, people]) => (
                      <div key={role}>
                        <div className="text-[10px] font-bold uppercase tracking-wide text-apple-gray-500 mb-0.5">{role}</div>
                        <div className="flex flex-col">
                          {people.map(p => (
                            <button
                              key={p.id}
                              onClick={() => handleAssignPerson(p.id)}
                              disabled={teamBusy}
                              title={`Assign ${p.name}`}
                              className="flex items-center gap-2 text-left rounded px-1.5 py-1 hover:bg-surface disabled:opacity-50 transition-colors"
                            >
                              <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-apple-gray-300"
                                style={{ backgroundColor: p.role?.color || '#8e8e93' }} />
                              <span className="min-w-0 flex-1 text-[11px] leading-snug text-apple-gray-900 [overflow-wrap:anywhere]">
                                {p.name}
                              </span>
                              {!accountPersonIds.has(p.id) && (
                                <span className="rounded-full bg-apple-gray-100 px-1.5 py-0.5 text-[9px] font-medium text-apple-gray-600">
                                  Other
                                </span>
                              )}
                              <Plus className="w-3.5 h-3.5 text-apple-blue-600 flex-shrink-0" />
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {team.length === 0 ? (
                <p className="text-xs text-apple-gray-400 italic">No one assigned to this note</p>
              ) : team.map(p => (
                <div key={p.id} className={`group flex items-center gap-2.5 py-1.5 min-w-0${p.archived_at ? ' is-archived-chip' : ''}`}>
                  <span className="w-2.5 h-2.5 rounded-full flex-shrink-0 border border-apple-gray-300"
                    style={{ backgroundColor: p.role?.color || '#8e8e93' }} />
                  <span className="min-w-0 flex-1 text-[11px] leading-snug text-apple-gray-900 [overflow-wrap:anywhere]">{p.name}{p.archived_at && <span className="archived-pill">archived</span>}</span>
                  <span className="min-w-0 text-right text-[10px] text-apple-gray-500 [overflow-wrap:anywhere]">{p.role?.name || p.role_type || ''}</span>
                  <button
                    onClick={() => handleUnassignPerson(p.id)}
                    disabled={teamBusy}
                    title="Remove from this note"
                    className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 3b. CUSTOMER CONTACTS (note-scoped, editable: link existing / create new / remove) */}
        <section className={card(false)}>
          <SectionHeader k="customers" icon={<Contact className="w-3.5 h-3.5" />}
            title="Customer Contacts" count={customers.length} />
          {state.open.customers && (
            <div className="px-3 pb-2.5 pt-0.5">
              {/* Add control */}
              <div className="flex items-center justify-end pb-1">
                <button
                  onClick={() => setAddingCustomer(a => !a)}
                  title="Add a customer / business partner"
                  className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                >
                  <UserPlus className="w-3 h-3" /> Add
                </button>
              </div>

              {addingCustomer && (
                <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
                  <div className="flex items-center gap-1.5">
                    <input
                      value={customerQuery}
                      onChange={e => setCustomerQuery(e.target.value)}
                      placeholder="Search contacts…"
                      className="flex-1 min-w-0 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                    />
                    <button
                      onClick={openNewCustomer}
                      title="Create a new customer / business partner"
                      className="flex items-center gap-1 flex-shrink-0 text-[12px] font-medium rounded px-2 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 transition-colors"
                    >
                      <Plus className="w-3 h-3" /> New
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto flex flex-col">
                    {customerCandidates.length === 0 ? (
                      <div className="px-1 py-0.5">
                        <p className="text-[11px] text-apple-gray-400 italic">
                          {accountCustomers.length === 0 ? 'No contacts available.' : 'No matching contacts'}
                        </p>
                        {customerQuery.trim() && (
                          <button
                            onClick={openNewCustomer}
                            className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-700 hover:text-apple-blue-800"
                          >
                            <Plus className="w-3 h-3" />
                            Create "{customerQuery.trim()}"
                          </button>
                        )}
                      </div>
                    ) : customerCandidates.map(c => (
                      <button
                        key={c.id}
                        onClick={() => handleAssignCustomer(c.id)}
                        disabled={customerBusy}
                        title={`Add ${c.name}`}
                        className="flex items-center gap-2 text-left rounded px-1.5 py-1 hover:bg-surface disabled:opacity-50 transition-colors min-w-0"
                      >
                        <span className="w-6 h-6 rounded-full bg-apple-gray-100 text-apple-gray-600 text-[9px] font-bold flex items-center justify-center flex-shrink-0">
                          {initials(c.name)}
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className="block text-[11px] text-apple-gray-900 leading-snug [overflow-wrap:anywhere]">{c.name}</span>
                          {c.title && <span className="block text-[10.5px] text-apple-gray-500 leading-snug [overflow-wrap:anywhere]">{c.title}</span>}
                        </span>
                        <Plus className="w-3.5 h-3.5 text-apple-blue-600 flex-shrink-0" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {customers.length === 0 ? (
                <p className="text-xs text-apple-gray-400 italic">No customer contacts</p>
              ) : customers.map(c => (
                <div key={c.id} className={`group flex items-start gap-2.5 py-1.5 min-w-0${c.archived_at ? ' is-archived-chip' : ''}`}>
                  <span className="w-7 h-7 mt-0.5 rounded-full bg-apple-gray-100 text-apple-gray-600 text-[10px] font-bold flex items-center justify-center flex-shrink-0">
                    {initials(c.name)}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="text-[11px] text-apple-gray-900 leading-snug [overflow-wrap:anywhere]">{c.name}{c.archived_at && <span className="archived-pill">archived</span>}</div>
                    {c.title && (
                      <div className="text-[11px] text-apple-gray-500 leading-snug [overflow-wrap:anywhere]">{c.title}</div>
                    )}
                    {(c.email || c.phone) && (
                      <div className="flex flex-wrap items-center gap-2.5 mt-0.5">
                        {c.email && (
                          <a
                            href={`mailto:${c.email}`}
                            title={c.email}
                            className="inline-flex items-center gap-1 text-[11px] text-apple-blue-600 hover:text-apple-blue-800 min-w-0"
                          >
                            <Mail className="w-3 h-3 flex-shrink-0" />
                            <span className="underline [overflow-wrap:anywhere]">{c.email}</span>
                          </a>
                        )}
                        {c.phone && (
                          <a
                            href={`tel:${c.phone}`}
                            title={c.phone}
                            className="inline-flex items-center gap-1 text-[11px] text-apple-blue-600 hover:text-apple-blue-800 flex-shrink-0"
                          >
                            <Phone className="w-3 h-3 flex-shrink-0" />
                            <span className="underline">{c.phone}</span>
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    onClick={() => handleUnassignCustomer(c.id)}
                    disabled={customerBusy}
                    title="Remove from this note"
                    className="flex-shrink-0 mt-0.5 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* LINKS (external: Salesforce opportunities + other links) — below the team */}
        <section className={card(false)}>
          <SectionHeader k="extlinks" icon={<LinkIcon className="w-3.5 h-3.5" />}
            title="Links" count={extLinksTotal} />
          {state.open.extlinks && (
            <div className="px-3 pb-3 pt-0.5">
              {/* Add control */}
              <div className="flex items-center justify-end pb-1">
                <button
                  onClick={() => setAddingLink(a => !a)}
                  title="Add a link to this note"
                  className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>
              {addingLink && (
                <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
                  {/* Link an EXISTING account link / opportunity */}
                  {linkableOpps.length > 0 && (
                    <>
                      <div className="flex items-center gap-1.5">
                        <BxSelect
                          value={linkExistingId}
                          onChange={e => setLinkExistingId(e.target.value)}
                          className="flex-1 min-w-0 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                        >
                          <option value="">Link existing…</option>
                          {linkableOpps.map(o => (
                            <option key={o.id} value={o.id}>{o.title}</option>
                          ))}
                        </BxSelect>
                        <button
                          onClick={handleLinkExisting}
                          disabled={!linkExistingId}
                          className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-gray-200 text-apple-gray-800 hover:bg-apple-gray-300 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          Link
                        </button>
                      </div>
                      <div className="flex items-center gap-2 my-0.5">
                        <span className="flex-1 h-px bg-apple-blue-200" />
                        <span className="text-[10px] uppercase tracking-wide text-apple-gray-400">or new</span>
                        <span className="flex-1 h-px bg-apple-blue-200" />
                      </div>
                    </>
                  )}
                  <input
                    value={newLinkTitle}
                    onChange={e => setNewLinkTitle(e.target.value)}
                    placeholder="Title"
                    className="w-full text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                  />
                  <div className="flex items-center gap-1.5">
                    <input
                      value={newLinkUrl}
                      onChange={e => setNewLinkUrl(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') handleAddExtLink(); }}
                      placeholder="https://…"
                      className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                    />
                    <button
                      onClick={handleAddExtLink}
                      disabled={!newLinkTitle.trim() || !newLinkUrl.trim()}
                      className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      Add
                    </button>
                  </div>
                </div>
              )}

              {extLinksTotal === 0 ? (
                <p className="text-xs text-apple-gray-400 italic">No links</p>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {([['Opportunities', oiLinks], ['Links', otherLinks]] as [string, Opportunity[]][]).map(([groupLabel, list]) =>
                    list.length > 0 ? (
                      <div key={groupLabel}>
                        <div className="text-[10px] font-bold uppercase tracking-wide text-apple-gray-500 mb-1">{groupLabel}</div>
                        <div className="flex flex-col gap-1">
                          {list.map(o => {
                            const linkInfo = getLinkIconInfo(o.link);
                            return (
                              <div key={o.id} className="group flex items-center gap-1.5">
                                {o.is_salesforce ? (
                                  <>
                                    {/* Salesforce opportunities open their detail page in Bublex; the icon goes to Salesforce. */}
                                    <button
                                      type="button"
                                      onClick={() => (onOpenOpportunity ? onOpenOpportunity(o.id) : navigate(`/opportunities/${o.id}`))}
                                      title={`${o.title}\nOpen opportunity details`}
                                      className="flex items-center gap-1.5 text-[12px] text-apple-blue-600 hover:text-apple-blue-800 flex-1 min-w-0 text-left"
                                    >
                                      <span className="flex-shrink-0 opacity-70 group-hover:opacity-100">{linkInfo.icon}</span>
                                      <span className="underline truncate leading-snug">{o.title}</span>
                                    </button>
                                    <a
                                      href={o.link}
                                      target="_blank"
                                      rel="noreferrer"
                                      title={`Open in ${linkInfo.name}`}
                                      className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-apple-blue-600"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  </>
                                ) : (
                                <a
                                  href={o.link}
                                  target="_blank"
                                  rel="noreferrer"
                                  title={`${o.title}\n${linkInfo.name} · ${o.link}`}
                                  className="flex items-center gap-1.5 text-[12px] text-apple-blue-600 hover:text-apple-blue-800 flex-1 min-w-0"
                                >
                                  <span className="flex-shrink-0 opacity-70 group-hover:opacity-100">{linkInfo.icon}</span>
                                  {/* Cropped to one line to avoid wraps; hover (title) shows the full link. */}
                                  <span className="underline truncate leading-snug">{o.title}</span>
                                </a>
                                )}
                                <button
                                  onClick={() => handleRemoveExtLink(o)}
                                  title="Remove from this note"
                                  className="flex-shrink-0 w-4 h-4 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : null
                  )}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 4. TAGS (editable) */}
        <section className={card(false)}>
          <SectionHeader k="tags" icon={<Tag className="w-3.5 h-3.5" />}
            title="Tags" count={tags.length} />
          {state.open.tags && (
            <div className="px-3 pb-3 pt-0.5">
              {/* Add control */}
              <div className="flex items-center justify-end pb-1.5">
                <button
                  onClick={() => setAddingTag(a => !a)}
                  title="Add a tag"
                  className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>
              {addingTag && (
                <div className="flex items-center gap-1.5 mb-2">
                  <input
                    value={newTag}
                    onChange={e => setNewTag(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && !tagBusy && newTag.trim()) handleAddTag(newTag); }}
                    placeholder="New tag…"
                    autoFocus
                    className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                  />
                  <button
                    onClick={() => handleAddTag(newTag)}
                    disabled={!newTag.trim() || tagBusy}
                    className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                  >
                    Add
                  </button>
                </div>
              )}
              {tags.length === 0 ? (
                <p className="text-xs text-apple-gray-400 italic">No tags</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {tags.map(t => (
                    <span key={t} className="group inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded bg-apple-blue-50 text-apple-blue-700 text-[11.5px] max-w-full [overflow-wrap:anywhere]">
                      {t}
                      <button
                        onClick={() => handleRemoveTag(t)}
                        disabled={tagBusy}
                        title="Remove tag"
                        className="w-3.5 h-3.5 rounded-full flex items-center justify-center text-apple-blue-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 4b. KEYWORDS (product mentions — editable, can be promoted to tags) */}
        <section className={card(false)}>
          <SectionHeader k="keywords" icon={<Hash className="w-3.5 h-3.5" />}
            title="Keywords" count={matchedProducts.length} />
          {state.open.keywords && (
            <div className="px-3 pb-3 pt-0.5">
              {/* Add control */}
              <div className="flex items-center justify-end pb-1.5">
                <button
                  onClick={() => setAddingKeyword(a => !a)}
                  title="Add a keyword to the dictionary"
                  className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                >
                  <Plus className="w-3 h-3" /> Add
                </button>
              </div>
              {addingKeyword && (
                <div className="flex flex-col gap-1.5 p-2 mb-2 rounded-lg border border-apple-blue-200 bg-apple-blue-50/40">
                  <div className="flex items-center gap-1.5">
                    <input
                      value={newKeyword}
                      onChange={e => setNewKeyword(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') handleAddKeyword(); }}
                      placeholder="New keyword…"
                      autoFocus
                      className="flex-1 text-[12px] rounded border border-apple-gray-300 bg-surface px-1.5 py-1 text-apple-gray-800"
                    />
                    <button
                      onClick={handleAddKeyword}
                      disabled={!newKeyword.trim() || keywordBusy}
                      className="text-[12px] font-medium rounded px-2.5 py-1 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      Add
                    </button>
                  </div>
                  <label className="flex items-center gap-1.5 text-[11px] text-apple-gray-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newKeywordCompetitor}
                      onChange={e => setNewKeywordCompetitor(e.target.checked)}
                      className="rounded border-apple-gray-300"
                    />
                    Mark as competitor
                  </label>
                  <p className="text-[10px] text-apple-gray-400 leading-snug">
                    Keywords appear here when their name is mentioned in the note. Use <span className="font-semibold">+</span> on a chip to also add it as a tag.
                  </p>
                </div>
              )}
              {matchedProducts.length === 0 ? (
                <p className="text-xs text-apple-gray-400 italic">No product mentions</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {matchedProducts.map(p => {
                    const isTag = (note.tags ?? []).some(t => t.toLowerCase() === p.product_name.toLowerCase());
                    return (
                      <span
                        key={p.id}
                        className={`group inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded text-[11.5px] max-w-full [overflow-wrap:anywhere] ${p.is_competitor ? 'bg-red-100 text-red-700' : 'bg-apple-blue-50 text-apple-blue-700'}`}
                      >
                        {p.product_name}
                        <button
                          onClick={() => handlePromoteKeyword(p.product_name)}
                          disabled={isTag || tagBusy}
                          title={isTag ? 'Already a tag' : 'Add as tag (stays a keyword)'}
                          className={`w-3.5 h-3.5 rounded-full flex items-center justify-center transition-colors ${isTag ? 'text-green-600' : 'text-apple-gray-400 hover:text-apple-blue-700 hover:bg-white/70'}`}
                        >
                          {isTag ? <Check className="w-2.5 h-2.5" /> : <Plus className="w-2.5 h-2.5" />}
                        </button>
                        <button
                          onClick={() => handleRemoveKeyword(p.id, p.product_name)}
                          disabled={keywordBusy}
                          title="Delete from product dictionary (affects all notes)"
                          className="w-3.5 h-3.5 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-700 hover:bg-red-100 disabled:opacity-50 transition-colors"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>

        {/* 5. ATTACHMENTS (images + generic files) */}
        <section className={card(false)}>
          <SectionHeader k="attachments" icon={<ImageIcon className="w-3.5 h-3.5" />}
            title="Attachments" count={images.length} />
          {state.open.attachments && (
            <div className="px-3 pb-3 pt-0.5">
              {/* Hidden file input + add control */}
              <input
                ref={fileInputRef}
                type="file"
                accept={FILE_ACCEPT}
                className="hidden"
                onChange={onFilePicked}
              />
              <div className="flex items-center justify-end pb-1.5">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadBusy}
                  title="Attach a file to this note"
                  className="flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 disabled:opacity-50 transition-colors"
                >
                  <Plus className="w-3 h-3" /> {uploadBusy ? 'Uploading…' : 'Add file'}
                </button>
              </div>

              {(() => {
                const imageItems = images.filter(im => (im.kind ?? 'image') === 'image');
                const fileItems = images.filter(im => im.kind === 'file');
                if (images.length === 0) {
                  return <p className="text-xs text-apple-gray-400 italic">No attachments</p>;
                }
                return (
                  <div className="flex flex-col gap-3">
                    {/* IMAGES — thumbnail grid (lightbox) */}
                    {imageItems.length > 0 && (
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wide text-apple-gray-500 mb-1.5">Images</div>
                        <div className="grid grid-cols-2 gap-2">
                          {imageItems.map(img => {
                            const iname = img.original_filename || img.filename;
                            return (
                              <div key={img.id} className="group relative border border-apple-gray-200 rounded-lg overflow-hidden hover:border-apple-blue-300 transition-colors">
                                <AttachmentAiDot file={img} className="absolute top-1 left-1 z-[2]" />
                                <button
                                  type="button"
                                  onClick={() => setLightbox({ src: getImageUrl(img.id), alt: iname })}
                                  title={`Preview ${iname}`}
                                  className="block w-full text-left"
                                >
                                  <img src={getImageUrl(img.id)} alt={iname}
                                    className="w-full h-16 object-cover bg-apple-gray-100" loading="lazy" />
                                  <div className="text-[10.5px] text-apple-gray-600 px-1.5 py-1 leading-snug [overflow-wrap:anywhere]">{iname}</div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAttachment(img.id, iname)}
                                  title="Delete image"
                                  className="absolute top-1 right-1 w-5 h-5 rounded flex items-center justify-center bg-white/85 text-apple-gray-500 hover:text-red-600 hover:bg-surface opacity-0 group-hover:opacity-100 transition-opacity"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* DOCUMENTS & FILES — rows with icon, name, size, download, vectorize, delete */}
                    {fileItems.length > 0 && (
                      <div>
                        <div className="text-[10px] font-bold uppercase tracking-wide text-apple-gray-500 mb-1.5">Documents &amp; Files</div>
                        <div className="flex flex-col gap-1.5">
                        {fileItems.map(f => {
                          const FIcon = fileIconFor(f.mime_type);
                          const name = f.original_filename || f.filename;
                          const hint = extractionHint(f.extraction_status);
                          const busy = !!vectorizeBusy[f.id];
                          return (
                            <div
                              key={f.id}
                              className="flex items-start gap-2 border border-apple-gray-200 rounded-lg p-2 min-w-0"
                            >
                              <FIcon className="w-4 h-4 mt-0.5 flex-shrink-0 text-apple-gray-500" />
                              <div className="flex-1 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => openFilePreview(f)}
                                  title={`Preview ${name}`}
                                  className="text-[12px] text-apple-gray-900 hover:text-apple-blue-700 hover:underline leading-snug [overflow-wrap:anywhere] text-left"
                                >
                                  {name}
                                </button>
                                <div className="flex items-center flex-wrap gap-x-2 gap-y-0.5 mt-0.5">
                                  {f.size_bytes != null && (
                                    <span className="text-[10.5px] text-apple-gray-500">{fmtSize(f.size_bytes)}</span>
                                  )}
                                  <a
                                    href={getDownloadUrl(f.id)}
                                    download
                                    title={`Download ${name}`}
                                    className="inline-flex items-center gap-1 text-[10.5px] text-apple-blue-600 hover:text-apple-blue-800"
                                  >
                                    <Download className="w-3 h-3 flex-shrink-0" />
                                    <span className="underline">Download</span>
                                  </a>
                                  {hint && (
                                    <span className={`text-[10px] ${hint.cls}`}>{hint.label}</span>
                                  )}
                                </div>
                                <AttachmentAiBadges file={f} className="mt-1 flex-wrap" />
                                <TranscriptToggle file={f} busy={busy} onChange={v => handleToggleTranscript(f.id, v)} className="mt-1 mr-3" />
                                <label
                                  title="Add file text to AI search/embeddings"
                                  className="mt-1 inline-flex items-center gap-1.5 text-[10.5px] text-apple-gray-600 cursor-pointer select-none"
                                >
                                  <input
                                    type="checkbox"
                                    checked={!!f.vectorize}
                                    disabled={busy}
                                    onChange={e => handleToggleVectorize(f.id, e.target.checked)}
                                    className="rounded border-apple-gray-300 disabled:opacity-50"
                                  />
                                  Vectorize
                                </label>
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDeleteAttachment(f.id, name)}
                                title="Delete attachment"
                                className="flex-shrink-0 mt-0.5 w-5 h-5 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                        </div>
                      </div>
                    )}

                    <div className="text-[10.5px] text-apple-gray-400 italic">Ordered by upload</div>
                  </div>
                );
              })()}
            </div>
          )}
        </section>

        {/* 6. DETAILS (note-scoped) */}
        <section className={card(false)}>
          <SectionHeader k="details" icon={<Info className="w-3.5 h-3.5" />}
            title="Details" />
          {state.open.details && (
            <div className="px-3 pb-3 pt-0.5 flex flex-col gap-2.5 text-[12px]">
              {/* Created */}
              <div className="flex items-start justify-between gap-2">
                <span className="text-apple-gray-500 flex-shrink-0">Created</span>
                <span className="text-apple-gray-800 text-right tabular-nums">{fmtDateTime(note.created_at)}</span>
              </div>
              {/* Updated */}
              <div className="flex items-start justify-between gap-2">
                <span className="text-apple-gray-500 flex-shrink-0">Updated</span>
                <span className="text-apple-gray-800 text-right tabular-nums">{fmtDateTime(note.updated_at)}</span>
              </div>
              {/* Vectorized */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-apple-gray-500">Vectorized</span>
                <span className="text-apple-gray-800 flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full flex-shrink-0 ${note.embedding_status === 'failed' ? 'bg-red-500' : note.embedding_status === 'pending' ? 'bg-amber-400 animate-pulse' : note.embedding_ready ? 'bg-green-500' : 'bg-apple-gray-300'}`} />
                  {noteIndexLabel(note.embedding_status, note.embedding_ready)}
                </span>
              </div>
              {/* Location (on-site only) */}
              {normalizeNoteType(note.meeting_type) === 'onsite' && (note.location_city || note.location_address) && (
                <div className="flex items-start justify-between gap-2">
                  <span className="text-apple-gray-500 flex-shrink-0">Location</span>
                  <span className="text-apple-gray-800 flex items-start gap-1 text-right min-w-0">
                    <MapPin className="w-3 h-3 mt-0.5 flex-shrink-0 text-apple-gray-400" />
                    <span className="break-words">
                      {note.location_city}
                      {note.location_address ? <span className="block text-apple-gray-500">{note.location_address}</span> : null}
                    </span>
                  </span>
                </div>
              )}
            </div>
          )}
        </section>

      </div>

      {lightbox && (
        <div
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
          <img
            src={lightbox.src}
            alt={lightbox.alt}
            onClick={(e) => e.stopPropagation()}
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}

      {/* ATTACHMENT PREVIEW — same shell as the Bubble context tiles */}
      {filePreview && (
        <div className="bento-preview-overlay" onClick={() => setFilePreview(null)}>
          <div className="bento-preview" onClick={e => e.stopPropagation()}>
            <div className="bento-preview-hd">
              <span className="bento-preview-nm">{filePreview.file.original_filename || filePreview.file.filename}</span>
              <a className="bento-preview-act" href={getDownloadUrl(filePreview.file.id)} title="Download" download><Download className="w-4 h-4" /></a>
              <button className="bento-preview-act" title="Close" onClick={() => setFilePreview(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="bento-preview-bd">
              {filePreview.mode === 'pdf' && (
                <iframe src={getImageUrl(filePreview.file.id)} title="PDF preview" />
              )}
              {(filePreview.mode === 'text' || filePreview.mode === 'markdown') && filePreview.loading && (
                <p className="bento-preview-msg">Loading preview…</p>
              )}
              {filePreview.mode === 'text' && !filePreview.loading && (
                <pre className="bento-preview-text">{filePreview.text}</pre>
              )}
              {filePreview.mode === 'markdown' && !filePreview.loading && (
                <div className="bento-preview-md">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{filePreview.text}</ReactMarkdown>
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

      {/* NEW PERSON popup */}
      {showNewPerson && (
        <div
          className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => { if (!npBusy) personClose.requestClose(); }}
        >
          <div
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
                  onKeyDown={e => { if (e.key === 'Enter') handleCreatePerson(); }}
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
                    const isCurrent = a.id === note?.account_id;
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
                onClick={handleCreatePerson}
                disabled={!np.name.trim() || npBusy}
                className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {npBusy ? 'Creating…' : 'Create & assign'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NEW CUSTOMER / BUSINESS PARTNER popup */}
      {showNewCustomer && (
        <div
          className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => { if (!ncBusy) customerClose.requestClose(); }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[88vh] flex flex-col bg-surface rounded-2xl shadow-2xl overflow-hidden"
          >
            {/* header */}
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

            {/* body */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Name *</span>
                <input
                  value={nc.name}
                  onChange={e => setNc(v => ({ ...v, name: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') handleCreateCustomer(); }}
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
                    placeholder="+49 …"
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

              {/* multi-account assignment */}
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
                    const isCurrent = a.id === note?.account_id;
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

            {/* footer */}
            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
              <button
                onClick={() => { if (!ncBusy) setShowNewCustomer(false); }}
                className="text-[13px] font-medium rounded-lg px-3.5 py-2 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateCustomer}
                disabled={!nc.name.trim() || ncBusy}
                className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {ncBusy ? 'Creating…' : 'Create & add'}
              </button>
            </div>
          </div>
        </div>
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

export default NoteInsightsRail;
