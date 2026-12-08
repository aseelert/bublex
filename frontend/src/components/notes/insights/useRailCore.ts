// Data, pickers and attachment state of the insights rail (moved verbatim from NoteInsightsRail.tsx).
import { appStorage } from '../../../utils/storage';
import { useEffect, useRef, useState } from 'react';
import { showToast } from '../../common/Toast';
import { useNavigate } from 'react-router-dom';
import { type Note, type ActionItem, type Person, type Account, type Customer, type Role } from '../../../types';
import { getActionItems, createActionItem, updateActionItem } from '../../../services/api/action-items.api';
import { getNoteLinks, createNoteLink, deleteNoteLink, type NoteLink } from '../../../services/api/note-links.api';
import { getAllAccountNotes } from '../../../services/api/notes.api';
import { getAccountPersons } from '../../../services/api/persons.api';
import { getCustomers } from '../../../services/api/customers.api';
import { getAccounts } from '../../../services/api/accounts.api';
import { getRoles } from '../../../services/api/roles.api';
import { getNoteImages, getImageUrl, uploadFile, setImageVectorize, setImageTranscript, deleteImage, getFileText, type NoteImage } from '../../../services/api/images.api';
import { getProductHighlights, type ProductHighlight } from '../../../services/api/product-highlights.api';
import { getOpportunities, type Opportunity } from '../../../services/api/opportunities.api';
import { useAgentDataChanged } from '../../../utils/agent/dataChanged';
import { useDialogClose, useEscapeClose } from '../../../hooks/useDialogClose';
import { clampRailWidth, RAIL_DEFAULT, readRailWidth, writeRailWidth } from '../../../utils/notes/railWidth';
import { loadState, LS_KEY, type RailState, type SectionKey } from './railUtils';

export function useRailCore(note: Note) {
  const navigate = useNavigate();
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
  const [state, setState] = useState<RailState>(loadState);
  const [railWidth, setRailWidth] = useState<number>(() => readRailWidth(appStorage));
  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = railWidth;
    let latest = startW;
    const move = (ev: PointerEvent) => { latest = clampRailWidth(startW + (startX - ev.clientX)); setRailWidth(latest); };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      writeRailWidth(appStorage, latest);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const onResizeKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home') return;
    e.preventDefault();
    const next = e.key === 'Home' ? RAIL_DEFAULT : clampRailWidth(railWidth + (e.key === 'ArrowLeft' ? 16 : -16));
    setRailWidth(next);
    writeRailWidth(appStorage, next);
  };
  const resetRailWidth = () => { setRailWidth(RAIL_DEFAULT); writeRailWidth(appStorage, RAIL_DEFAULT); };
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
      showToast(`Upload failed: ${file.name}. Check the file type is allowed.`, 'error');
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
    try { appStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* ignore */ }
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

  const toggleRail = () => setState(s => ({ ...s, collapsed: !s.collapsed }));
  const expandRail = () => setState(s => ({ ...s, collapsed: false }));
  const toggleSec = (key: SectionKey) =>
    setState(s => ({ ...s, open: { ...s.open, [key]: !s.open[key] } }));

  return {
    railWidth, startResize, onResizeKey, resetRailWidth,
    navigate,
    lightbox,
    setLightbox,
    state,
    setState,
    actionItems,
    setActionItems,
    links,
    setLinks,
    images,
    setImages,
    productHighlights,
    setProductHighlights,
    fileInputRef,
    uploadBusy,
    setUploadBusy,
    pendingAttachDelete,
    setPendingAttachDelete,
    filePreview,
    setFilePreview,
    openFilePreview,
    vectorizeBusy,
    setVectorizeBusy,
    addingTeam,
    setAddingTeam,
    accountPersons,
    setAccountPersons,
    accountPersonIds,
    setAccountPersonIds,
    teamQuery,
    setTeamQuery,
    teamBusy,
    setTeamBusy,
    showNewPerson,
    setShowNewPerson,
    np,
    setNp,
    npAccountIds,
    setNpAccountIds,
    roles,
    setRoles,
    npBusy,
    setNpBusy,
    addingTag,
    setAddingTag,
    newTag,
    setNewTag,
    tagBusy,
    setTagBusy,
    addingKeyword,
    setAddingKeyword,
    newKeyword,
    setNewKeyword,
    newKeywordCompetitor,
    setNewKeywordCompetitor,
    keywordBusy,
    setKeywordBusy,
    addingCustomer,
    setAddingCustomer,
    accountCustomers,
    setAccountCustomers,
    accountCustomerIds,
    setAccountCustomerIds,
    customerQuery,
    setCustomerQuery,
    customerBusy,
    setCustomerBusy,
    showNewCustomer,
    setShowNewCustomer,
    nc,
    setNc,
    ncAccountIds,
    setNcAccountIds,
    allAccounts,
    setAllAccounts,
    ncBusy,
    setNcBusy,
    personClose,
    customerClose,
    adding,
    setAdding,
    accountNotes,
    setAccountNotes,
    pickTarget,
    setPickTarget,
    pickType,
    setPickType,
    addingAI,
    setAddingAI,
    newAITitle,
    setNewAITitle,
    linkAIId,
    setLinkAIId,
    accountActionItems,
    setAccountActionItems,
    extOpps,
    setExtOpps,
    addingLink,
    setAddingLink,
    newLinkTitle,
    setNewLinkTitle,
    newLinkUrl,
    setNewLinkUrl,
    accountOpps,
    setAccountOpps,
    linkExistingId,
    setLinkExistingId,
    loadExtOpps,
    loadLinks,
    loadActionItems,
    loadImages,
    shouldAutoVectorize,
    handleUploadFile,
    onFilePicked,
    handleToggleTranscript,
    handleToggleVectorize,
    handleDeleteAttachment,
    confirmDeleteAttachment,
    goToNote,
    handleAddLink,
    handleDeleteLink,
    handleCreateAI,
    handleLinkAI,
    handleRemoveAIFromNote,
    toggleRail,
    expandRail,
    toggleSec,
  };
}
