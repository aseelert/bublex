/**
 * NoteEditorLogic
 * ===============
 * 
 * Business logic, handlers, and custom hooks for the NoteEditor component.
 * Extracted from NoteEditor.tsx for better maintainability and AI-assisted coding.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useCancelableRequest } from '../../../hooks/useCancelableRequest';
import { isAiStopped } from '../../../utils/ai/aiStop';
import { isNoteLimitError } from '../../../services/api/sponsor.api';
import { parseEditConflict, withExpectedUpdatedAt, type EditConflict } from '../../../utils/editConflict';
import type { Customer, MeetingType, Note, NoteCreate, NoteUpdate, Person, Role, SalesforceOpportunity } from '../../../types';
import {
  createNote,
  updateNote,
  getAccountPersons,
  createPerson,
  updatePersonAccounts,
  getAccount,
  updateAccount,
  regenerateNoteEmbedding,
  rewriteNote,
  linkImagesToNote,
  generateTitle,
  getCustomers,
  createCustomer,
  updateCustomerAccounts,
  getRoles,
  suggestNoteMetadata,
  checkDuplicates,
  getPerson,
  getCustomer,
  getNote,
} from '../../../services/api';
import type { DuplicateCheckRequest, DuplicateKind, DuplicateMatch } from '../../../services/api';
import { matchesToWarnAbout } from '../../../utils/duplicates/duplicateWarning';
import type { MetadataSuggestions } from '../../../services/api';
import { makeUndoEntry, undoNeedsConfirmation, undoResult } from '../../../utils/editor/rewriteUndo';
import type { RewriteUndoEntry } from '../../../utils/editor/rewriteUndo';
import { openSuggestions } from '../../../utils/editor/metadataSuggestions';
import {
  DRAFT_INTERVAL_MS,
  browserStorage,
  classifyDraft,
  draftKey,
  fieldsEqual,
  hasMeaningfulText,
  makeDraft,
  normalizeFields,
  purgeExpiredDrafts,
  readDraft,
  removeDraft,
  writeDraft,
} from '../../../utils/editor/noteDraft';
import type { DraftFields, NoteDraft } from '../../../utils/editor/noteDraft';
import { clampTitle } from '../../../utils/editor/noteTitle';
import { useEscapeClose } from '../../../hooks/useDialogClose';
import { getTodayDate } from './NoteEditorTypes';
import type { NoteEditorProps } from './NoteEditorTypes';

/**
 * Normalize a stored meeting_type (a plain string that may still hold the
 * legacy 'online' value until the backend migration runs) into the current
 * taxonomy: customer | onsite | email | partner | internal | generic.
 * Legacy 'online' -> 'customer'; 'onsite' stays 'onsite' (On-site Customer).
 */
function normalizeMeetingType(value: string | null | undefined): MeetingType {
  switch (value) {
    case 'online':
    case 'customer':
      return 'customer';
    case 'onsite':
      return 'onsite';
    case 'email':
      return 'email';
    case 'partner':
      return 'partner';
    case 'generic':
      return 'generic';
    case 'internal':
      return 'internal';
    default:
      return 'internal';
  }
}

/** The editor fields of a saved note (or of an empty form) in the shape used for drafts and comparing. */
function fieldsFromNote(source: Note | undefined, isDuplicate = false): DraftFields {
  return {
    title: source?.title || '',
    content: isDuplicate ? '' : (source?.content || ''),
    dueDate: source?.due_date || getTodayDate(),
    meetingType: normalizeMeetingType(source?.meeting_type),
    locationCity: source?.location_city || '',
    locationAddress: source?.location_address || '',
    selectedPersons: source?.assigned_persons?.map((p) => p.id) || [],
    selectedCustomers: source?.assigned_customers?.map((c) => c.id) || [],
    selectedTags: source?.tags || [],
  };
}

/** What the recovery banner shows (BL-010). */
export interface DraftBanner {
  kind: 'restore' | 'conflict';
  /** When the draft was written (epoch ms). */
  savedAt: number;
  /** For `conflict`: when the saved note was last changed. */
  serverUpdatedAt?: string;
}

/**
 * Custom hook that encapsulates all the business logic for NoteEditor
 */
export function useNoteEditorLogic({
  accountId,
  note,
  duplicateFrom,
  onClose,
  onSave,
  onOpenExistingNote,
  initialTitle,
  initialContent,
}: NoteEditorProps) {
  // State management
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [meetingType, setMeetingType] = useState<MeetingType>('internal');
  const [locationCity, setLocationCity] = useState('');
  const [locationAddress, setLocationAddress] = useState('');
  const [selectedPersons, setSelectedPersons] = useState<number[]>([]);
  const [selectedCustomers, setSelectedCustomers] = useState<number[]>([]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [persons, setPersons] = useState<Person[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [accountPersonIds, setAccountPersonIds] = useState<Set<number>>(new Set());
  const [accountCustomerIds, setAccountCustomerIds] = useState<Set<number>>(new Set());
  const [tagInput, setTagInput] = useState('');
  const [noteOpportunities, setNoteOpportunities] = useState<SalesforceOpportunity[]>([]);
  const [allOpportunities, setAllOpportunities] = useState<SalesforceOpportunity[]>([]);
  const [opportunityTitle, setOpportunityTitle] = useState('');
  const [opportunityLink, setOpportunityLink] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [autoSavedNoteId, setAutoSavedNoteId] = useState<number | null>(note?.id ?? null);
  const [lastAutoSavedAt, setLastAutoSavedAt] = useState<Date | null>(null);
  const [isEmbedding, setIsEmbedding] = useState(false);
  const [isRewriting, setIsRewriting] = useState(false);
  const rewriteRequest = useCancelableRequest(); // the Stop button next to "Rewriting"
  const titleRequest = useCancelableRequest();
  const [rewrittenContent, setRewrittenContent] = useState<string | null>(null);
  const [editableRewrittenContent, setEditableRewrittenContent] = useState<string>('');
  const [showRewritePreview, setShowRewritePreview] = useState(false);
  const [showRewriteRenderedPreview, setShowRewriteRenderedPreview] = useState(false);
  const [rewriteModelUsed, setRewriteModelUsed] = useState<string | null>(null);
  // BL-020: how the rewrite is compared with the original, and the way back after Apply.
  const [rewriteViewMode, setRewriteViewMode] = useState<'changes' | 'side'>('changes');
  const [rewriteUndo, setRewriteUndo] = useState<RewriteUndoEntry | null>(null);
  const [showUndoConfirm, setShowUndoConfirm] = useState(false);
  const [showApplyConfirm, setShowApplyConfirm] = useState(false);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  // Optimistic locking: the note was saved elsewhere since this editor loaded it.
  const [editConflict, setEditConflict] = useState<EditConflict<Note> | null>(null);
  const lockBaseRef = useRef<string | null>(null); // updated_at this editor last saw (sent as expected_updated_at)
  const overwriteOnceRef = useRef(false); // the user chose "Keep my version"
  const [targetLanguage, setTargetLanguage] = useState<'auto' | 'de' | 'en'>('auto');
  const [autoSaveEnabled, setAutoSaveEnabled] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [showRawText, setShowRawText] = useState(false);
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false);
  // Inline validation + transient save feedback for the title/save flow.
  const [titleError, setTitleError] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error'>('idle');
  const [showNewPerson, setShowNewPerson] = useState(false);
  const [newPerson, setNewPerson] = useState({ name: '', roleId: '' });
  const [roles, setRoles] = useState<Role[]>([]);
  const [newPersonBusy, setNewPersonBusy] = useState(false);
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ name: '', title: '', email: '', phone: '', address: '' });
  const [newCustomerBusy, setNewCustomerBusy] = useState(false);

  // Suggestions (BL-018): read-only hints, nothing changes until the user accepts one.
  const [suggestions, setSuggestions] = useState<MetadataSuggestions | null>(null);
  const [suggestionsBusy, setSuggestionsBusy] = useState(false);
  const [suggestionsError, setSuggestionsError] = useState<string | null>(null);
  const [dismissedSuggestions, setDismissedSuggestions] = useState<Set<string>>(new Set());

  // Duplicate warning (BL-019): shown before something that seems to exist is created.
  const [duplicatePrompt, setDuplicatePrompt] = useState<{
    kind: DuplicateKind;
    matches: DuplicateMatch[];
    createAnyway: () => void;
    useExisting?: (match: DuplicateMatch) => void;
  } | null>(null);

  // Refs
  const lastSavedSnapshot = useRef<string>('');
  const uploadedImageIds = useRef<string[]>([]);
  const autoSaveInFlight = useRef(false);
  const noteLimitHitRef = useRef(false); // the free note limit refused this new note (see saveNote)
  const initialStateRef = useRef<string>('');

  // Draft recovery (BL-010): unsaved state is mirrored into the browser while the editor is dirty.
  const [draftBanner, setDraftBanner] = useState<DraftBanner | null>(null);
  const currentDraftKey = draftKey({ accountId, noteId: note?.id, duplicateFromId: duplicateFrom?.id });
  const draftKeyRef = useRef(currentDraftKey);
  draftKeyRef.current = currentDraftKey;
  const latestFieldsRef = useRef<DraftFields | null>(null);
  const pendingDraftRef = useRef<NoteDraft | null>(null); // a found draft the user has not decided on yet
  const pendingServerUpdatedAtRef = useRef<string | null>(null);
  const baseUpdatedAtRef = useRef<string | null>(null);

  const lastMirroredRef = useRef<string | null>(null);
  const readyRef = useRef(false); // set once the editor shows the saved note (before that, empty fields are not an edit)
  const discardedRef = useRef(false); // the user threw the changes away: do not mirror them again

  // Load persons + customers on mount (and when the account changes)
  useEffect(() => {
    loadPersons();
    loadCustomers();
  }, [accountId]);

  // Clear the inline title error as soon as the user provides a valid title.
  useEffect(() => {
    if (title.trim() && titleError) setTitleError(null);
  }, [title, titleError]);

  // Auto-dismiss the transient "Saved" success feedback after a short delay.
  useEffect(() => {
    if (saveStatus !== 'success') return;
    const timer = window.setTimeout(() => setSaveStatus('idle'), 2500);
    return () => window.clearTimeout(timer);
  }, [saveStatus]);

  // Initialize state from note or duplicateFrom
  useEffect(() => {
    const source = duplicateFrom ?? note;
    if (!source) {
      setTitle(initialTitle ?? '');
      setContent(initialContent ?? '');
      setDueDate(getTodayDate());
      setMeetingType('internal');
      setLocationCity('');
      setLocationAddress('');
      setSelectedPersons([]);
      setSelectedCustomers([]);
      setSelectedTags([]);
      setAutoSavedNoteId(null);
      setLastAutoSavedAt(null);
      lastSavedSnapshot.current = '';
      return;
    }

    const newNoteId = duplicateFrom ? null : source.id;
    const sourceContent = duplicateFrom ? '' : (source.content || '');
    console.log('NoteEditor: Loading note content, length:', sourceContent.length, 'preview:', sourceContent.substring(0, 100));
    
    setTitle(source.title || '');
    setContent(sourceContent);
    setDueDate(source.due_date || getTodayDate());
    setMeetingType(normalizeMeetingType(source.meeting_type));
    setLocationCity(source.location_city || '');
    setLocationAddress(source.location_address || '');
    setSelectedPersons(source.assigned_persons?.map((p) => p.id) || []);
    setSelectedCustomers(source.assigned_customers?.map((c) => c.id) || []);
    setSelectedTags(source.tags || []);
    setAutoSavedNoteId(newNoteId);
    
    const timestamp = source.updated_at ? (source.updated_at.endsWith('Z') ? source.updated_at : source.updated_at + 'Z') : new Date().toISOString();
    setLastAutoSavedAt(new Date(timestamp));
    lastSavedSnapshot.current = '';
  }, [note, duplicateFrom]);

  // Load opportunities when note changes
  useEffect(() => {
    loadNoteOpportunities();
  }, [accountId, note?.id, duplicateFrom?.id]);

  useEffect(() => {
    if (!showNewPerson || roles.length > 0) return;
    let active = true;
    getRoles()
      .then((items) => { if (active) setRoles(items); })
      .catch(() => {});
    return () => { active = false; };
  }, [showNewPerson, roles.length]);

  // The version this editor loaded. Only an own save moves it: a refreshed copy of the note from
  // the parent must not, or a change made elsewhere would go unnoticed. (It is filled in late when
  // the note arrived without a timestamp.)
  const lockNoteIdRef = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    const id = duplicateFrom ? null : (note?.id ?? null);
    if (lockNoteIdRef.current !== id) {
      lockNoteIdRef.current = id;
      lockBaseRef.current = null;
      setEditConflict(null);
    }
    if (!duplicateFrom && lockBaseRef.current === null && note?.updated_at) lockBaseRef.current = note.updated_at;
  }, [note?.id, note?.updated_at, duplicateFrom]);

  // Track initial state for unsaved changes detection
  useEffect(() => {
    const source = duplicateFrom ?? note;
    const initialState = JSON.stringify({
      title: source?.title || '',
      content: duplicateFrom ? '' : (source?.content || ''),
      dueDate: source?.due_date || getTodayDate(),
      meetingType: normalizeMeetingType(source?.meeting_type),
      locationCity: source?.location_city || '',
      locationAddress: source?.location_address || '',
      selectedPersons: source?.assigned_persons?.map((p) => p.id) || [],
      selectedCustomers: source?.assigned_customers?.map((c) => c.id) || [],
      selectedTags: source?.tags || [],
    });
    initialStateRef.current = initialState;
  }, [note?.id, duplicateFrom?.id]);

  // Current editor state in the shape used for drafts and for the unsaved-changes check.
  latestFieldsRef.current = {
    title,
    content,
    dueDate,
    meetingType,
    locationCity,
    locationAddress,
    selectedPersons,
    selectedCustomers,
    selectedTags,
  };

  // True when the editor differs from the saved note. Trailing blanks and the order of people/tags
  // do not count, so a rich-text editor that tidies the text on load does not look like an edit.
  const isDirty = useCallback((): boolean => {
    const current = latestFieldsRef.current;
    if (!current || !initialStateRef.current) return false;
    try {
      return !fieldsEqual(JSON.parse(initialStateRef.current) as DraftFields, current);
    } catch {
      return true;
    }
  }, []);

  const hasUnsavedChanges = isDirty;

  // The first render that matches the saved note marks the editor as loaded; edits come after that.
  useEffect(() => {
    if (!readyRef.current && !isDirty()) readyRef.current = true;
  });

  // Mirror the unsaved state into the browser. Skipped while a found draft waits for a decision
  // (it must not be overwritten) and after the user chose to discard the changes.
  const mirrorDraft = useCallback(() => {
    if (!readyRef.current || discardedRef.current || pendingDraftRef.current || !isDirty()) return;
    const fields = latestFieldsRef.current;
    if (!fields) return;
    if (draftKeyRef.current.includes('.new.') && !hasMeaningfulText(fields)) return;
    const signature = JSON.stringify(normalizeFields(fields));
    if (signature === lastMirroredRef.current) return;
    const result = writeDraft(browserStorage(), makeDraft(draftKeyRef.current, fields, baseUpdatedAtRef.current));
    if (result === 'ok') lastMirroredRef.current = signature;
  }, [isDirty]);

  const clearDraft = useCallback(() => {
    removeDraft(browserStorage(), draftKeyRef.current);
    lastMirroredRef.current = null;
  }, []);

  useEffect(() => {
    const timer = window.setInterval(mirrorDraft, DRAFT_INTERVAL_MS);
    const onLeave = () => mirrorDraft();
    const onVisibility = () => { if (document.visibilityState === 'hidden') mirrorDraft(); };
    // Leaving the page with unsaved changes: keep a last copy and let the browser ask first.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty()) return;
      mirrorDraft();
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('pagehide', onLeave);
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', onLeave);
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibility);
      mirrorDraft(); // the editor is going away (route change, other note): keep what is unsaved
    };
  }, [mirrorDraft, isDirty]);

  // On open: is there a draft of this note? Never applied automatically; the user chooses.
  useEffect(() => {
    let cancelled = false;
    const key = draftKeyRef.current;
    const source = duplicateFrom ?? note;
    pendingDraftRef.current = null;
    pendingServerUpdatedAtRef.current = null;
    lastMirroredRef.current = null;
    discardedRef.current = false;
    readyRef.current = false;
    baseUpdatedAtRef.current = duplicateFrom ? null : (note?.updated_at ?? null);
    setDraftBanner(null);

    const storage = browserStorage();
    purgeExpiredDrafts(storage);
    const draft = readDraft(storage, key);
    if (!draft) return;
    pendingDraftRef.current = draft; // hold mirroring until we know what to offer

    const decide = (saved: Note | undefined) => {
      if (cancelled) return;
      const offer = classifyDraft(draft, {
        fields: fieldsFromNote(saved, !!duplicateFrom),
        updatedAt: duplicateFrom ? null : (saved?.updated_at ?? null),
        isNewNote: !note?.id,
      });
      if (offer.kind === 'none') {
        pendingDraftRef.current = null;
        removeDraft(storage, key); // nothing to recover
        return;
      }
      pendingServerUpdatedAtRef.current = offer.kind === 'conflict' ? offer.serverUpdatedAt : (saved?.updated_at ?? null);
      setDraftBanner({
        kind: offer.kind,
        savedAt: draft.savedAt,
        serverUpdatedAt: offer.kind === 'conflict' ? offer.serverUpdatedAt : undefined,
      });
    };

    if (note?.id && !duplicateFrom) {
      // Compare with the note as saved right now, not with the copy the list handed us.
      getNote(note.id).then(decide, () => decide(source));
    } else {
      decide(source);
    }
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentDraftKey]);

  // Put the draft into the editor (the saved note is only replaced when the user saves).
  const restoreDraft = useCallback(() => {
    const draft = pendingDraftRef.current;
    if (!draft) return;
    const f = draft.fields;
    setTitle(clampTitle(f.title));
    setContent(f.content);
    setDueDate(f.dueDate);
    setMeetingType(normalizeMeetingType(f.meetingType));
    setLocationCity(f.locationCity);
    setLocationAddress(f.locationAddress);
    setSelectedPersons(f.selectedPersons);
    setSelectedCustomers(f.selectedCustomers);
    setSelectedTags(f.selectedTags);
    // The user has seen that the saved note is newer (if it is): from here the draft builds on that version.
    if (pendingServerUpdatedAtRef.current) baseUpdatedAtRef.current = pendingServerUpdatedAtRef.current;
    pendingDraftRef.current = null;
    setDraftBanner(null);
  }, []);

  const discardDraft = useCallback(() => {
    pendingDraftRef.current = null;
    clearDraft();
    setDraftBanner(null);
  }, [clearDraft]);

  // Conflict dialog: "Reload" takes the stored version into the editor, "Keep my version" saves over it.
  const reloadAfterConflict = useCallback(() => {
    const current = editConflict?.current;
    setEditConflict(null);
    if (!current) return;
    const f = fieldsFromNote(current);
    setTitle(f.title);
    setContent(f.content);
    setDueDate(f.dueDate);
    setMeetingType(normalizeMeetingType(f.meetingType));
    setLocationCity(f.locationCity);
    setLocationAddress(f.locationAddress);
    setSelectedPersons(f.selectedPersons);
    setSelectedCustomers(f.selectedCustomers);
    setSelectedTags(f.selectedTags);
    lockBaseRef.current = current.updated_at;
    baseUpdatedAtRef.current = current.updated_at;
    initialStateRef.current = JSON.stringify(f);
    discardDraft();
    onSave(current);
  }, [editConflict, discardDraft, onSave]);

  const overwriteAfterConflict = useCallback(() => {
    if (editConflict?.currentUpdatedAt) lockBaseRef.current = editConflict.currentUpdatedAt;
    overwriteOnceRef.current = true;
    void saveNote(false).then((ok) => { if (ok) setEditConflict(null); });
  }, [editConflict]); // eslint-disable-line react-hooks/exhaustive-deps

  // Handle close request with unsaved changes check
  const handleCloseRequest = useCallback(() => {
    if (hasUnsavedChanges()) {
      setShowCloseConfirm(true);
    } else {
      onClose();
    }
  }, [hasUnsavedChanges, onClose]);

  // Close and throw the changes away (the user chose "Discard changes"); an undecided draft is kept.
  const confirmClose = useCallback(() => {
    setShowCloseConfirm(false);
    if (!pendingDraftRef.current) clearDraft();
    discardedRef.current = true;
    onClose();
  }, [onClose, clearDraft]);

  // Esc: shared dialog stack (top-most only); the unsaved-changes box has its own Esc = keep editing.
  useEscapeClose(handleCloseRequest);

  // Handle image upload callback
  const handleImageUpload = useCallback((imageId: string) => {
    const noteId = note?.id ?? autoSavedNoteId;
    if (!noteId) {
      uploadedImageIds.current.push(imageId);
      console.log('NoteEditor: Tracked uploaded image for later linking:', imageId);
    }
  }, [note?.id, autoSavedNoteId]);

  // Load persons for the account
  const loadPersons = async () => {
    try {
      const accountScoped = await getAccountPersons(accountId);
      const scopedIds = new Set(accountScoped.map((person) => person.id));
      setAccountPersonIds(scopedIds);
      setPersons(accountScoped);
    } catch (error) {
      console.error('Failed to load persons:', error);
    }
  };

  // Load customer contacts for the account. Missing contacts should be created
  // through the New flow so the picker stays account-scoped.
  const loadCustomers = async () => {
    try {
      const accountScoped = await getCustomers({ account_id: accountId, limit: 500 });
      const scopedIds = new Set(accountScoped.map((customer) => customer.id));
      setAccountCustomerIds(scopedIds);
      setCustomers(accountScoped);
    } catch (error) {
      console.error('Failed to load customers:', error);
    }
  };

  // Load opportunities for the note
  const loadNoteOpportunities = async () => {
    try {
      const account = await getAccount(accountId);
      setAllOpportunities(account.salesforce_opportunities || []);
      const sourceNoteId = note?.id ?? duplicateFrom?.id;
      if (!sourceNoteId) {
        setNoteOpportunities([]);
        return;
      }
      const related = account.salesforce_opportunities?.filter(
        (opportunity) => opportunity.note_ids?.includes(sourceNoteId)
      );
      if (duplicateFrom) {
        setNoteOpportunities(
          (related || []).map((opportunity) => ({
            ...opportunity,
            note_ids: [],
          }))
        );
      } else {
        setNoteOpportunities(related || []);
      }
    } catch (error) {
      console.error('Failed to load opportunities:', error);
    }
  };

  // Main save function
  const saveNote = async (closeAfter: boolean, silent = false): Promise<boolean> => {
    try {
      const trimmedTitle = title.trim();
      if (!trimmedTitle) {
        if (!silent) {
          setErrorMessage('Title is required.');
        }
        return false;
      }

      const account = await getAccount(accountId);
      const existingOpps = account.salesforce_opportunities || [];
      const draftTitle = opportunityTitle.trim();
      const draftLink = opportunityLink.trim();
      const targetId = note?.id ?? autoSavedNoteId;
      if (editConflict && !overwriteOnceRef.current) return false; // wait for the user's choice in the conflict dialog
      const opportunitiesToSave =
        draftTitle && draftLink
          ? [
              ...noteOpportunities,
              { title: draftTitle, link: draftLink, note_ids: targetId ? [targetId] : [] },
            ]
          : noteOpportunities;

      let savedNote: Note | undefined;

      if (targetId) {
        // Update existing note
        const contentStr = typeof content === 'string' ? content : String(content || '');
        console.log('Saving note with content type:', typeof contentStr, 'length:', contentStr.length);
        
        const update: NoteUpdate = {
          title: trimmedTitle,
          content: contentStr,
          due_date: dueDate || undefined,
          meeting_type: meetingType,
          location_visited: meetingType === 'onsite',
          ...(meetingType === 'onsite' ? {
            location_city: locationCity || undefined,
            location_address: locationAddress || undefined,
          } : {}),
          assigned_person_ids: selectedPersons,
          customer_ids: selectedCustomers,
          tags: selectedTags,
        };

        const overwrite = overwriteOnceRef.current;
        overwriteOnceRef.current = false;
        let updatedNote: Note;
        try {
          updatedNote = await updateNote(targetId, withExpectedUpdatedAt(update, lockBaseRef.current, overwrite));
        } catch (error) {
          const conflict = parseEditConflict<Note>(error);
          if (!conflict) throw error;
          setEditConflict(conflict);
          return false;
        }
        lockBaseRef.current = updatedNote.updated_at;
        savedNote = updatedNote;
        const timestamp = updatedNote.updated_at.endsWith('Z') ? updatedNote.updated_at : updatedNote.updated_at + 'Z';
        setLastAutoSavedAt(new Date(timestamp));
        
        // Link uploaded images
        if (uploadedImageIds.current.length > 0) {
          try {
            await linkImagesToNote(targetId, uploadedImageIds.current);
            uploadedImageIds.current = [];
          } catch (error) {
            console.error('Failed to link images to note:', error);
          }
        }

        // Update opportunities
        const updatedOpps = existingOpps.map((opportunity) => {
          if (!opportunity.note_ids?.includes(targetId)) {
            return opportunity;
          }
          return {
            ...opportunity,
            note_ids: (opportunity.note_ids || []).filter((id) => id !== targetId),
          };
        });
        
        const mergedOpps = opportunitiesToSave.map((opportunity) => {
          const existing = updatedOpps.find((item) => item.link === opportunity.link);
          if (existing) {
            return {
              ...existing,
              note_ids: Array.from(new Set([...(existing.note_ids || []), targetId])),
            };
          }
          return {
            ...opportunity,
            note_ids: [targetId],
          };
        });
        
        const deduped = [...updatedOpps, ...mergedOpps].reduce((acc, opportunity) => {
          const existing = acc.find((item) => item.link === opportunity.link);
          if (existing) {
            existing.note_ids = Array.from(
              new Set([...(existing.note_ids || []), ...(opportunity.note_ids || [])])
            );
            return acc;
          }
          acc.push(opportunity);
          return acc;
        }, [] as SalesforceOpportunity[]);
        
        await updateAccount(accountId, { salesforce_opportunities: deduped });
      } else {
        // Create new note
        const contentStr = typeof content === 'string' ? content : String(content || '');
        console.log('Creating note with content type:', typeof contentStr, 'length:', contentStr.length);
        
        const create: NoteCreate = {
          account_id: accountId,
          title: trimmedTitle,
          content: contentStr,
          due_date: dueDate || undefined,
          meeting_type: meetingType,
          location_visited: meetingType === 'onsite',
          ...(meetingType === 'onsite' ? {
            location_city: locationCity || undefined,
            location_address: locationAddress || undefined,
          } : {}),
          assigned_person_ids: selectedPersons,
          customer_ids: selectedCustomers,
          tags: selectedTags,
        };

        const createdNote = await createNote(create);
        savedNote = createdNote;
        lockBaseRef.current = createdNote.updated_at;
        setAutoSavedNoteId(createdNote.id);
        const timestamp = createdNote.updated_at.endsWith('Z') ? createdNote.updated_at : createdNote.updated_at + 'Z';
        setLastAutoSavedAt(new Date(timestamp));
        
        // Link uploaded images
        if (uploadedImageIds.current.length > 0) {
          try {
            await linkImagesToNote(createdNote.id, uploadedImageIds.current);
            uploadedImageIds.current = [];
          } catch (error) {
            console.error('Failed to link images to note:', error);
          }
        }

        if (opportunitiesToSave.length > 0) {
          const mergedOpps = opportunitiesToSave.map((opportunity) => {
            const existing = existingOpps.find((item) => item.link === opportunity.link);
            if (existing) {
              return {
                ...existing,
                note_ids: Array.from(new Set([...(existing.note_ids || []), createdNote.id])),
              };
            }
            return {
              ...opportunity,
              note_ids: [createdNote.id],
            };
          });
          
          const deduped = [...existingOpps, ...mergedOpps].reduce((acc, opportunity) => {
            const existing = acc.find((item) => item.link === opportunity.link);
            if (existing) {
              existing.note_ids = Array.from(
                new Set([...(existing.note_ids || []), ...(opportunity.note_ids || [])])
              );
              return acc;
            }
            acc.push(opportunity);
            return acc;
          }, [] as SalesforceOpportunity[]);
          
          await updateAccount(accountId, { salesforce_opportunities: deduped });
        }
      }

      // Update initial state reference
      initialStateRef.current = JSON.stringify({
        title,
        content,
        dueDate,
        meetingType,
        locationCity,
        locationAddress,
        selectedPersons,
        selectedCustomers,
        selectedTags,
      });

      // Saved: the browser copy is no longer needed (an undecided older draft is kept).
      baseUpdatedAtRef.current = savedNote?.updated_at ?? baseUpdatedAtRef.current;
      if (!pendingDraftRef.current) clearDraft();

      onSave(savedNote);
      if (closeAfter) {
        onClose();
      }
      return true;
    } catch (error) {
      console.error('Failed to save note:', error);
      if (isNoteLimitError(error)) {
        // The free note limit: the limit dialog explains it (NoteLimitDialog); auto-save stops trying for this new note.
        noteLimitHitRef.current = true;
        return false;
      }
      if (!silent) {
        setErrorMessage('Failed to save note.');
      }
      return false;
    }
  };

  // Auto-save logic
  const performAutoSave = useCallback(async () => {
    if (!autoSaveEnabled || autoSaveInFlight.current || loading) return;
    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    if (!trimmedTitle && !trimmedContent) return;
    
    const currentNoteId = note?.id ?? autoSavedNoteId;
    if (noteLimitHitRef.current && !currentNoteId) return; // a new note that does not fit the free limit: only an explicit Save asks again
    const snapshot = JSON.stringify({
      noteId: currentNoteId,
      title: trimmedTitle,
      content: trimmedContent,
      dueDate,
      meetingType,
      locationCity,
      locationAddress,
      selectedPersons: [...selectedPersons].sort(),
      selectedCustomers: [...selectedCustomers].sort(),
      selectedTags: [...selectedTags].sort(),
    });

    if (snapshot === lastSavedSnapshot.current) return;
    autoSaveInFlight.current = true;
    
    try {
      const saved = await saveNote(false, true);
      if (saved) {
        lastSavedSnapshot.current = snapshot;
        setLastAutoSavedAt(new Date());
      }
    } catch (error) {
      console.error('Auto-save failed:', error);
    } finally {
      autoSaveInFlight.current = false;
    }
  }, [
    accountId,
    autoSavedNoteId,
    autoSaveEnabled,
    note?.id,
    content,
    dueDate,
    locationAddress,
    locationCity,
    meetingType,
    loading,
    selectedPersons,
    selectedCustomers,
    selectedTags,
    title,
  ]);

  // Auto-save intervals
  useEffect(() => {
    const interval = window.setInterval(() => {
      void performAutoSave();
    }, 60000);
    return () => window.clearInterval(interval);
  }, [performAutoSave]);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      void performAutoSave();
    }, 5000);
    return () => window.clearTimeout(timeout);
  }, [content, dueDate, locationAddress, locationCity, meetingType, selectedPersons, selectedCustomers, selectedTags, title, performAutoSave]);

  // Inline title validation. Returns true when the title is valid (non-empty
  // after trimming) and sets/clears the inline error message accordingly.
  const validateTitle = useCallback((): boolean => {
    if (!title.trim()) {
      setTitleError('Title is required.');
      return false;
    }
    setTitleError(null);
    return true;
  }, [title]);

  // Duplicate check: never blocks. A failing check (backend down, feature off) means "no warning".
  const findDuplicates = async (request: DuplicateCheckRequest): Promise<DuplicateMatch[]> => {
    try {
      return matchesToWarnAbout(await checkDuplicates(request));
    } catch (error) {
      console.warn('Duplicate check failed, continuing without warning:', error);
      return [];
    }
  };

  const cancelDuplicatePrompt = () => setDuplicatePrompt(null);

  const runSave = async (closeAfter: boolean, skipDuplicateCheck: boolean) => {
    if (loading) return; // guard against double-submit
    if (!validateTitle()) return;
    setLoading(true);
    setSaveStatus('idle');
    try {
      const isNew = !(note?.id ?? autoSavedNoteId) && !duplicateFrom;
      if (isNew && !skipDuplicateCheck) {
        const matches = await findDuplicates({ kind: 'note', account_id: accountId, title: title.trim(), content });
        if (matches.length > 0) {
          setDuplicatePrompt({
            kind: 'note',
            matches,
            createAnyway: () => {
              setDuplicatePrompt(null);
              void runSave(closeAfter, true);
            },
            useExisting: onOpenExistingNote
              ? (match) => {
                  setDuplicatePrompt(null);
                  onOpenExistingNote(match.id);
                }
              : undefined,
          });
          return;
        }
      }
      const ok = await saveNote(closeAfter);
      setSaveStatus(ok ? 'success' : 'error');
    } catch {
      setSaveStatus('error');
    } finally {
      setLoading(false);
    }
  };

  // Handlers
  const handleSave = () => runSave(true, false);

  const handleSaveWithoutClose = () => runSave(false, false);

  // "Save and close" from the unsaved-changes dialog.
  const saveAndCloseFromConfirm = () => {
    setShowCloseConfirm(false);
    void handleSave();
  };

  const handleRegenerateEmbedding = async () => {
    if (!note?.id || isEmbedding) return;
    setIsEmbedding(true);
    try {
      const saved = await saveNote(false, true);
      if (!saved) {
        setErrorMessage('Please save the note first (title is required).');
        setIsEmbedding(false);
        return;
      }
      
      await new Promise(resolve => setTimeout(resolve, 1000));
      await regenerateNoteEmbedding(note.id);
      await new Promise(resolve => setTimeout(resolve, 500));
      
      onSave();
    } catch (error) {
      console.error('Failed to regenerate embedding:', error);
      setErrorMessage('Failed to regenerate embedding. Please try saving the note first.');
    } finally {
      setIsEmbedding(false);
    }
  };

  const handleRewrite = async () => {
    if (!content.trim() || isRewriting) return;
    setIsRewriting(true);
    setRewriteModelUsed(null);
    const signal = rewriteRequest.start();
    try {
      const response = await rewriteNote(
        content,
        accountId,
        note?.id,
        title || undefined,
        selectedTags.length > 0 ? selectedTags : undefined,
        selectedPersons.length > 0 ? selectedPersons : undefined,
        targetLanguage,
        signal
      );
      setRewrittenContent(response.rewritten_content);
      setEditableRewrittenContent(response.rewritten_content);
      setShowRewritePreview(true);
      setRewriteModelUsed(response.model_used || null);
    } catch (error) {
      if (isAiStopped(error)) return; // stopped: the text stays as it was, no preview, no error
      console.error('Failed to rewrite note:', error);
      setErrorMessage('Failed to rewrite note content.');
    } finally {
      setIsRewriting(false);
    }
  };
  const stopRewrite = () => { rewriteRequest.stop(); setIsRewriting(false); };

  const handleApplyRewrite = () => {
    setShowApplyConfirm(true);
  };

  const confirmApplyRewrite = () => {
    if (editableRewrittenContent) {
      setRewriteUndo(makeUndoEntry(content, editableRewrittenContent));
      setContent(editableRewrittenContent);
      setRewrittenContent(null);
      setEditableRewrittenContent('');
      setShowRewritePreview(false);
      setShowApplyConfirm(false);
      setRewriteModelUsed(null);
    }
  };

  const performUndoRewrite = () => {
    if (!rewriteUndo) return;
    setContent(undoResult(rewriteUndo));
    setRewriteUndo(null);
    setShowUndoConfirm(false);
  };

  // Undo the last applied rewrite; asks first when the text was edited after applying.
  const handleUndoRewrite = () => {
    if (!rewriteUndo) return;
    if (undoNeedsConfirmation(rewriteUndo, content)) setShowUndoConfirm(true);
    else performUndoRewrite();
  };

  const dismissRewriteUndo = () => {
    setRewriteUndo(null);
    setShowUndoConfirm(false);
  };

  const handleCancelRewrite = () => {
    setRewrittenContent(null);
    setEditableRewrittenContent('');
    setShowRewritePreview(false);
    setShowApplyConfirm(false);
    setRewriteModelUsed(null);
  };

  const handleGenerateTitle = async () => {
    if (!content.trim() || isGeneratingTitle) return;
    setIsGeneratingTitle(true);
    try {
      const response = await generateTitle(content, 60, targetLanguage, titleRequest.start());
      setTitle(clampTitle(response.title));
    } catch (error) {
      if (isAiStopped(error)) return; // stopped: the title stays as it was
      console.error('Failed to generate title:', error);
      setErrorMessage('Failed to generate title.');
    } finally {
      setIsGeneratingTitle(false);
    }
  };

  const togglePerson = (personId: number) => {
    setSelectedPersons((prev) =>
      prev.includes(personId) ? prev.filter((id) => id !== personId) : [...prev, personId]
    );
  };

  const toggleCustomer = (customerId: number) => {
    setSelectedCustomers((prev) =>
      prev.includes(customerId) ? prev.filter((id) => id !== customerId) : [...prev, customerId]
    );
  };

  const useExistingPerson = async (personId: number) => {
    setNewPersonBusy(true);
    try {
      const existing = await getPerson(personId);
      const accountIds = Array.from(new Set([...(existing.accounts || []).map((a) => a.id), accountId]));
      const updated = await updatePersonAccounts(personId, accountIds);
      setPersons((prev) => [...prev.filter((person) => person.id !== personId), updated]);
      setAccountPersonIds((prev) => new Set([...prev, personId]));
      setSelectedPersons((prev) => (prev.includes(personId) ? prev : [...prev, personId]));
      setNewPerson({ name: '', roleId: '' });
      setShowNewPerson(false);
    } catch (error) {
      console.error('Failed to use existing person:', error);
      setErrorMessage('Failed to add the existing team member.');
    } finally {
      setNewPersonBusy(false);
    }
  };

  const handleCreatePerson = async () => {
    const name = newPerson.name.trim();
    if (!name || newPersonBusy) return;
    setNewPersonBusy(true);
    const matches = await findDuplicates({ kind: 'person', name });
    if (matches.length > 0) {
      setNewPersonBusy(false);
      setDuplicatePrompt({
        kind: 'person',
        matches,
        createAnyway: () => {
          setDuplicatePrompt(null);
          void createPersonNow();
        },
        useExisting: (match) => {
          setDuplicatePrompt(null);
          void useExistingPerson(match.id);
        },
      });
      return;
    }
    await createPersonNow();
  };

  const createPersonNow = async () => {
    const name = newPerson.name.trim();
    if (!name) return;
    setNewPersonBusy(true);
    try {
      const created = await createPerson({
        name,
        role_id: newPerson.roleId ? Number(newPerson.roleId) : undefined,
      });
      await updatePersonAccounts(created.id, [accountId]);
      setPersons((prev) => [...prev.filter((person) => person.id !== created.id), created]);
      setAccountPersonIds((prev) => new Set([...prev, created.id]));
      setSelectedPersons((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      setNewPerson({ name: '', roleId: '' });
      setShowNewPerson(false);
    } catch (error) {
      console.error('Failed to create person:', error);
      setErrorMessage('Failed to create team member.');
    } finally {
      setNewPersonBusy(false);
    }
  };

  const useExistingCustomer = async (customerId: number) => {
    setNewCustomerBusy(true);
    try {
      const existing = await getCustomer(customerId);
      const accountIds = Array.from(new Set([...(existing.accounts || []).map((a) => a.id), accountId]));
      const updated = await updateCustomerAccounts(customerId, accountIds);
      setCustomers((prev) => [...prev.filter((customer) => customer.id !== customerId), updated]);
      setAccountCustomerIds((prev) => new Set([...prev, customerId]));
      setSelectedCustomers((prev) => (prev.includes(customerId) ? prev : [...prev, customerId]));
      setNewCustomer({ name: '', title: '', email: '', phone: '', address: '' });
      setShowNewCustomer(false);
    } catch (error) {
      console.error('Failed to use existing customer:', error);
      setErrorMessage('Failed to add the existing customer contact.');
    } finally {
      setNewCustomerBusy(false);
    }
  };

  const handleCreateCustomer = async () => {
    const name = newCustomer.name.trim();
    if (!name || newCustomerBusy) return;
    setNewCustomerBusy(true);
    const matches = await findDuplicates({ kind: 'customer', name, email: newCustomer.email.trim() || undefined });
    if (matches.length > 0) {
      setNewCustomerBusy(false);
      setDuplicatePrompt({
        kind: 'customer',
        matches,
        createAnyway: () => {
          setDuplicatePrompt(null);
          void createCustomerNow();
        },
        useExisting: (match) => {
          setDuplicatePrompt(null);
          void useExistingCustomer(match.id);
        },
      });
      return;
    }
    await createCustomerNow();
  };

  const createCustomerNow = async () => {
    const name = newCustomer.name.trim();
    if (!name) return;
    setNewCustomerBusy(true);
    try {
      const created = await createCustomer({
        name,
        title: newCustomer.title.trim() || undefined,
        email: newCustomer.email.trim() || undefined,
        phone: newCustomer.phone.trim() || undefined,
        address: newCustomer.address.trim() || undefined,
      });
      await updateCustomerAccounts(created.id, [accountId]);
      setCustomers((prev) => [...prev.filter((customer) => customer.id !== created.id), created]);
      setAccountCustomerIds((prev) => new Set([...prev, created.id]));
      setSelectedCustomers((prev) => (prev.includes(created.id) ? prev : [...prev, created.id]));
      setNewCustomer({ name: '', title: '', email: '', phone: '', address: '' });
      setShowNewCustomer(false);
    } catch (error) {
      console.error('Failed to create customer:', error);
      setErrorMessage('Failed to create customer contact.');
    } finally {
      setNewCustomerBusy(false);
    }
  };

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleSuggestMetadata = async () => {
    setSuggestionsBusy(true);
    setSuggestionsError(null);
    try {
      setSuggestions(
        await suggestNoteMetadata({
          title,
          content,
          account_id: accountId,
          tags: selectedTags,
          assigned_person_ids: selectedPersons,
          customer_ids: selectedCustomers,
        }),
      );
    } catch (error) {
      console.error('Failed to load suggestions:', error);
      setSuggestionsError('Could not load suggestions.');
    } finally {
      setSuggestionsBusy(false);
    }
  };

  const dismissSuggestion = (key: string) => setDismissedSuggestions((prev) => new Set(prev).add(key));
  const acceptTagSuggestion = (tag: string) => setSelectedTags((prev) => (prev.includes(tag) ? prev : [...prev, tag]));
  const acceptPersonSuggestion = (personId: number) =>
    setSelectedPersons((prev) => (prev.includes(personId) ? prev : [...prev, personId]));
  const acceptCustomerSuggestion = (customerId: number) =>
    setSelectedCustomers((prev) => (prev.includes(customerId) ? prev : [...prev, customerId]));
  const openMetadataSuggestions = openSuggestions(
    suggestions,
    { tags: selectedTags, personIds: selectedPersons, customerIds: selectedCustomers },
    dismissedSuggestions,
  );

  const addTag = () => {
    const tag = tagInput.trim();
    if (!tag) return;
    setSelectedTags((prev) => (prev.includes(tag) ? prev : [...prev, tag]));
    setTagInput('');
  };

  const addOpportunity = async () => {
    const title = opportunityTitle.trim();
    const link = opportunityLink.trim();
    if (!title || !link) return;
    const alreadyOnNote = noteOpportunities.some((item) => item.link === link);
    const matches = alreadyOnNote ? [] : await findDuplicates({ kind: 'opportunity', title, link, account_id: accountId });
    if (matches.length > 0) {
      setDuplicatePrompt({
        kind: 'opportunity',
        matches,
        createAnyway: () => {
          setDuplicatePrompt(null);
          appendOpportunity(title, link);
        },
      });
      return;
    }
    appendOpportunity(title, link);
  };

  const appendOpportunity = (title: string, link: string) => {
    setNoteOpportunities((prev) => [
      ...prev,
      { title, link, note_ids: note?.id ? [note.id] : [] },
    ]);
    setOpportunityTitle('');
    setOpportunityLink('');
  };

  const updateOpportunity = (index: number, field: 'title' | 'link', value: string) => {
    setNoteOpportunities((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
  };

  const removeOpportunity = (index: number) => {
    setNoteOpportunities((prev) => prev.filter((_, idx) => idx !== index));
  };

  const assignExistingOpportunity = (opportunity: SalesforceOpportunity) => {
    const noteId = note?.id;
    setNoteOpportunities((prev) => [
      ...prev,
      {
        ...opportunity,
        note_ids: Array.from(
          new Set([...(opportunity.note_ids || []), ...(noteId ? [noteId] : [])])
        ),
      },
    ]);
  };

  // Computed values
  const availableOpportunities = allOpportunities.filter(
    (opportunity) =>
      !opportunity.note_ids?.includes(note?.id || -1) &&
      !noteOpportunities.some((item) => item.link === opportunity.link)
  );

  const filteredPersons = [...persons].sort((a, b) => {
    const aSelected = selectedPersons.includes(a.id);
    const bSelected = selectedPersons.includes(b.id);
    if (aSelected && !bSelected) return -1;
    if (!aSelected && bSelected) return 1;
    const aAccount = accountPersonIds.has(a.id);
    const bAccount = accountPersonIds.has(b.id);
    if (aAccount && !bAccount) return -1;
    if (!aAccount && bAccount) return 1;
    return a.name.localeCompare(b.name);
  });

  // Customer contacts with the currently-selected ones floated to the top,
  // mirroring filteredPersons.
  const filteredCustomers = [...customers].sort((a, b) => {
    const aSelected = selectedCustomers.includes(a.id);
    const bSelected = selectedCustomers.includes(b.id);
    if (aSelected && !bSelected) return -1;
    if (!aSelected && bSelected) return 1;
    const aAccount = accountCustomerIds.has(a.id);
    const bAccount = accountCustomerIds.has(b.id);
    if (aAccount && !bAccount) return -1;
    if (!aAccount && bAccount) return 1;
    return a.name.localeCompare(b.name);
  });

  return {
    // State
    title,
    setTitle,
    content,
    setContent,
    dueDate,
    setDueDate,
    meetingType,
    setMeetingType,
    locationCity,
    setLocationCity,
    locationAddress,
    setLocationAddress,
    selectedPersons,
    selectedCustomers,
    selectedTags,
    tagInput,
    setTagInput,
    noteOpportunities,
    opportunityTitle,
    setOpportunityTitle,
    opportunityLink,
    setOpportunityLink,
    loading,
    errorMessage,
    setErrorMessage,
    autoSavedNoteId,
    lastAutoSavedAt,
    isEmbedding,
    isRewriting,
    rewrittenContent,
    editableRewrittenContent,
    setEditableRewrittenContent,
    showRewritePreview,
    showRewriteRenderedPreview,
    setShowRewriteRenderedPreview,
    rewriteModelUsed,
    rewriteViewMode,
    setRewriteViewMode,
    rewriteUndo,
    showUndoConfirm,
    setShowUndoConfirm,
    handleUndoRewrite,
    performUndoRewrite,
    dismissRewriteUndo,
    showApplyConfirm,
    setShowApplyConfirm,
    showCloseConfirm,
    editConflict,
    dismissEditConflict: () => setEditConflict(null),
    reloadAfterConflict,
    overwriteAfterConflict,
    setShowCloseConfirm,
    targetLanguage,
    setTargetLanguage,
    autoSaveEnabled,
    setAutoSaveEnabled,
    showPreview,
    setShowPreview,
    showRawText,
    setShowRawText,
    isGeneratingTitle,
    titleError,
    saveStatus,
    validateTitle,
    showNewPerson,
    setShowNewPerson,
    newPerson,
    setNewPerson,
    roles,
    newPersonBusy,
    showNewCustomer,
    setShowNewCustomer,
    newCustomer,
    setNewCustomer,
    newCustomerBusy,

    // Computed
    availableOpportunities,
    filteredPersons,
    filteredCustomers,
    accountPersonIds,
    accountCustomerIds,

    // Handlers
    handleCloseRequest,
    confirmClose,
    saveAndCloseFromConfirm,
    draftBanner,
    restoreDraft,
    discardDraft,
    handleImageUpload,
    handleSave,
    handleSaveWithoutClose,
    handleRegenerateEmbedding,
    handleRewrite,
    stopRewrite,
    handleApplyRewrite,
    confirmApplyRewrite,
    handleCancelRewrite,
    handleGenerateTitle,
    stopGenerateTitle: () => { titleRequest.stop(); setIsGeneratingTitle(false); },
    togglePerson,
    toggleCustomer,
    handleCreatePerson,
    handleCreateCustomer,
    toggleTag,
    addTag,
    duplicatePrompt,
    cancelDuplicatePrompt,
    suggestions,
    suggestionsBusy,
    suggestionsError,
    openMetadataSuggestions,
    handleSuggestMetadata,
    dismissSuggestion,
    acceptTagSuggestion,
    acceptPersonSuggestion,
    acceptCustomerSuggestion,
    addOpportunity,
    updateOpportunity,
    removeOpportunity,
    assignExistingOpportunity,
  };
}
