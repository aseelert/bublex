import { useState, useEffect, useRef } from 'react';
import { X, FileText, Search, Sparkles, Eye, EyeOff, Plus, CheckCircle2, Circle, Clock, XCircle, Building2, Globe, Archive, ArchiveRestore } from 'lucide-react';
import { useLayoutContext } from '../../contexts/LayoutContext';
import AiBubbles from '../common/AiBubbles';
import AiModelPill from '../common/AiModelPill';
import { useDialogClose } from '../../hooks/useDialogClose';
import UnsavedChangesDialog from '../common/UnsavedChangesDialog';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import type { ActivityDraft } from '../../services/api/ai-operations.api';
import { makeUndoEntry, undoNeedsConfirmation, undoResult } from '../../utils/editor/rewriteUndo';
import type { RewriteUndoEntry } from '../../utils/editor/rewriteUndo';
import RewriteDiffView from '../notes/editor/RewriteDiffView';
import { getAllAccountNotes, getAccountPersons, getCustomers, rewriteNote, generateTitle, getDefaultActivityAccount, archiveActionItem, unarchiveActionItem } from '../../services/api';
import type { ActionItem, ActionItemStatus, Account, Person, Note, Customer } from '../../types';
import MarkdownView from '../common/MarkdownView';
import { getAccountBrand } from '../../utils/account';
import { DEFAULT_EVENT_MINUTES, addMinutes, archivedLabel, completedLabel, dueSummary, dueTimesError, dueTimesFor, endOptions, quickDates, shiftEnd, startOptions } from './activityUtils';
import LexicalEditor from '../ai/LexicalEditor';
import SmartTextarea from '../common/SmartTextarea';
import PersonAssigner from './PersonAssigner';
import ActivityCalendarBox from './ActivityCalendarBox';
import VoiceRecorder from '../notes/VoiceRecorder';
import { appendTranscript } from '../notes/voiceUtils';
import NotePreviewDialog from './NotePreviewDialog';
import { highlightProductNames, highlightDates, highlightEmails, highlightLinks, type ProductHighlight } from '../../utils/formatting';
import { getProductHighlights } from '../../services/api';
import ModalDialog from '../common/ModalDialog';
import { EDIT_CONFLICT_MESSAGE, EDIT_CONFLICT_TITLE, parseEditConflict, withExpectedUpdatedAt, type EditConflict } from '../../utils/editConflict';
import BubbleActionItemEditor from './BubbleActionItemEditor';
import BxSelect from '../common/BxSelect';
import { confirmDialog } from '../common/confirmDialog';

interface ActionItemEditorProps {
  item: ActionItem | null;
  /** Prefill for a NEW item (e.g. AI draft from a note). Ignored when editing `item`. */
  draft?: ActivityDraft | null;
  accounts: Account[];
  /** Status a NEW item starts with (the + of a board column). */
  defaultStatus?: ActionItemStatus;
  onSave: (data: {
    account_id: number;
    note_ids?: number[];
    title: string;
    description?: string;
    status?: ActionItemStatus;
    assigned_person_ids?: number[];
    customer_ids?: number[];
    due_date?: string | null;
    due_time?: string | null;
    due_end_time?: string | null;
    include_in_calendar?: boolean;
    /** Optimistic locking: the updated_at this editor loaded (only for a saved activity). */
    expected_updated_at?: string;
  }) => Promise<unknown>;
  onClose: () => void;
  /** Called after the activity was archived or unarchived from the editor, so the caller can refresh its list. */
  onArchiveChange?: (item: ActionItem) => void | Promise<void>;
  /** Bubble editor: shows a Delete row for a saved activity; the caller deletes it and closes the editor. */
  onDelete?: (id: number) => void | Promise<void>;
}

function ActionItemEditor({ item, draft, accounts, defaultStatus, onSave, onClose, onArchiveChange, onDelete }: ActionItemEditorProps) {
  const bubble = useLayoutContext().layout === 'bubble';
  // Helper to get date + 2 days in YYYY-MM-DD format
  const getDefaultDueDate = () => {
    const date = new Date();
    date.setDate(date.getDate() + 2);
    return date.toISOString().split('T')[0];
  };

  const [accountId, setAccountId] = useState<number>(item?.account_id || draft?.account_id || accounts[0]?.id || 0);
  const [selectedNoteIds, setSelectedNoteIds] = useState<number[]>(item?.note_ids || draft?.note_ids || []);
  const [selectedPersonIds, setSelectedPersonIds] = useState<number[]>(item?.assigned_person_ids || draft?.assigned_person_ids || []);
  const [selectedCustomerIds, setSelectedCustomerIds] = useState<number[]>(
    item?.customer_ids || item?.assigned_customers?.map((c) => c.id) || draft?.customer_ids || []
  );
  const [availableNotes, setAvailableNotes] = useState<Note[]>([]);
  const [availablePersons, setAvailablePersons] = useState<Person[]>([]);
  const [availableCustomers, setAvailableCustomers] = useState<Customer[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);
  const [loadingPersons, setLoadingPersons] = useState(false);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [title, setTitle] = useState(item?.title || draft?.title || '');
  const [description, setDescription] = useState(item?.description || draft?.description || '');
  const [status, setStatus] = useState<ActionItemStatus>(item?.status || defaultStatus || 'open');
  const [archived, setArchived] = useState(item?.is_archived ?? false);
  const [archiveInfo, setArchiveInfo] = useState<Pick<ActionItem, 'archived_by' | 'archived_at'>>({ archived_by: item?.archived_by, archived_at: item?.archived_at });
  const [archiving, setArchiving] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [dueDate, setDueDate] = useState(item?.due_date || draft?.due_date || getDefaultDueDate());
  // Outlook style: a date, an "all day" switch, and (when not all day) a start and an end time.
  const initialStart = (item?.due_time || '').slice(0, 5);
  const [allDay, setAllDay] = useState(!initialStart);
  const [dueTime, setDueTime] = useState(initialStart);
  const [dueEndTime, setDueEndTime] = useState(
    (item?.due_end_time || '').slice(0, 5) || (initialStart ? addMinutes(initialStart, DEFAULT_EVENT_MINUTES) : '')
  );
  const [inCalendar, setInCalendar] = useState(item?.include_in_calendar !== false);
  const dueMode = allDay ? 'date' : 'range';
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  // Optimistic locking: updated_at this editor last saw; null = do not check (new activity or after "Keep my version").
  const lockBaseRef = useRef<string | null>(item?.updated_at ?? null);
  const [editConflict, setEditConflict] = useState<EditConflict<ActionItem> | null>(null);
  useEffect(() => { lockBaseRef.current = item?.updated_at ?? null; }, [item?.updated_at, item?.id]);
  
  const featureEnabled = useFeatureFlags();
  const allowNoAccount = featureEnabled('accountless_activities');
  // General activities (no customer account) live on the default account.
  const [defaultAccount, setDefaultAccount] = useState<{ id: number; name: string } | null>(null);

  // Account selector with search
  const [showAccountPopup, setShowAccountPopup] = useState(false);
  const [accountSearchQuery, setAccountSearchQuery] = useState('');
  
  // Notes selector with search
  const [showNotesPopup, setShowNotesPopup] = useState(false);
  // Preview a note without changing the assignment; Assign / Unassign happen inside the preview.
  const [previewNoteId, setPreviewNoteId] = useState<number | null>(null);
  // Previous / Next walks the account's notes, plus assigned ones that are not in that list.
  const previewIds = [...availableNotes.map((n) => n.id), ...selectedNoteIds.filter((id) => !availableNotes.some((n) => n.id === id))];
  const [notesSearchQuery, setNotesSearchQuery] = useState('');
  
  // AI Rewrite functionality
  const [isRewriting, setIsRewriting] = useState(false);
  const [, setRewrittenContent] = useState<string | null>(null);
  const [editableRewrittenContent, setEditableRewrittenContent] = useState<string>('');
  const [showRewritePreview, setShowRewritePreview] = useState(false);
  const [showRewriteRenderedPreview, setShowRewriteRenderedPreview] = useState(false);
  const [rewriteModelUsed, setRewriteModelUsed] = useState<string | null>(null);
  const [showApplyConfirm, setShowApplyConfirm] = useState(false);
  // BL-020: diff of the rewrite and the way back after Apply.
  const [showRewriteChanges, setShowRewriteChanges] = useState(false);
  const [rewriteUndo, setRewriteUndo] = useState<RewriteUndoEntry | null>(null);
  const [targetLanguage, setTargetLanguage] = useState<'auto' | 'de' | 'en'>('auto');
  
  // AI Title Generation
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false);
  
  // Raw/Preview toggle for description
  const [showRawDescription, setShowRawDescription] = useState(false);
  
  // Product highlights for description preview
  const [productHighlights, setProductHighlights] = useState<ProductHighlight[]>([]);

  const fillFrom = (item: ActionItem) => {
    {
      setAccountId(item.account_id);
      setSelectedNoteIds(item.note_ids || []);
      setSelectedPersonIds(item.assigned_person_ids || []);
      setSelectedCustomerIds(item.customer_ids || item.assigned_customers?.map((c) => c.id) || []);
      setTitle(item.title);
      setDescription(item.description || '');
      setStatus(item.status);
      setArchived(item.is_archived ?? false);
      setArchiveInfo({ archived_by: item.archived_by, archived_at: item.archived_at });
      setDueDate(item.due_date || getDefaultDueDate());
      const start = (item.due_time || '').slice(0, 5);
      setAllDay(!start);
      setDueTime(start);
      setDueEndTime((item.due_end_time || '').slice(0, 5) || (start ? addMinutes(start, DEFAULT_EVENT_MINUTES) : ''));
      setInCalendar(item.include_in_calendar !== false);
    }
  };
  useEffect(() => { if (item) fillFrom(item); }, [item]); // eslint-disable-line react-hooks/exhaustive-deps

  // Conflict dialog: "Reload" takes the stored version into the form, "Keep my version" saves over it.
  const reloadAfterConflict = () => {
    const current = editConflict?.current;
    setEditConflict(null);
    if (!current) return;
    fillFrom(current);
    lockBaseRef.current = current.updated_at ?? null;
    setSavedState(null); // the form now equals the stored activity: not dirty
  };
  const overwriteAfterConflict = () => {
    lockBaseRef.current = null;
    setEditConflict(null);
    void handleSave(false);
  };

  // Unsaved-input guard (#156): snapshot of the form once it has been filled from `item`.
  const formState = JSON.stringify([accountId, selectedNoteIds, selectedPersonIds, selectedCustomerIds, title, description, status, dueDate, allDay, dueTime, dueEndTime]);
  const [formReady, setFormReady] = useState(false);
  const [savedState, setSavedState] = useState<string | null>(null);
  useEffect(() => { setFormReady(true); }, []);
  useEffect(() => {
    if (formReady && savedState === null) setSavedState(formState);
  }, [formReady, savedState, formState]);
  const isDirty = savedState !== null && savedState !== formState;

  useEffect(() => {
    getDefaultActivityAccount().then(setDefaultAccount).catch(() => setDefaultAccount(null));
  }, []);

  useEffect(() => {
    if (accountId) {
      loadNotes();
      loadPersons();
      loadCustomers();
    } else {
      setAvailableNotes([]);
      setAvailablePersons([]);
      setAvailableCustomers([]);
    }
  }, [accountId]);
  
  // Auto-select data techsales person when account changes (only for new items)
  useEffect(() => {
    if (!item && !draft && accountId && availablePersons.length > 0) {
      const dataTechsales = availablePersons.find(p => p.role_type === 'data_techsales');
      if (dataTechsales && !selectedPersonIds.includes(dataTechsales.id)) {
        setSelectedPersonIds([dataTechsales.id]);
      }
    }
  }, [accountId, availablePersons, item]);

  // Load product highlights for preview
  useEffect(() => {
    const loadProductHighlights = async () => {
      try {
        const highlights = await getProductHighlights();
        setProductHighlights(highlights);
      } catch (error) {
        console.error('Failed to load product highlights:', error);
      }
    };
    loadProductHighlights();
  }, []);

  const loadPersons = async () => {
    if (!accountId) return;
    setLoadingPersons(true);
    try {
      const accountScoped = await getAccountPersons(accountId);
      const scopedIds = new Set(accountScoped.map((person) => person.id));
      setAvailablePersons(accountScoped);
      setSelectedPersonIds((prev) => prev.filter((id) => scopedIds.has(id)));
    } catch (error) {
      console.error('Failed to load persons:', error);
      setAvailablePersons([]);
      setSelectedPersonIds([]);
    } finally {
      setLoadingPersons(false);
    }
  };

  const loadCustomers = async () => {
    if (!accountId) return;
    setLoadingCustomers(true);
    try {
      const accountScoped = await getCustomers({ account_id: accountId, limit: 500 });
      const scopedIds = new Set(accountScoped.map((customer) => customer.id));
      setAvailableCustomers(accountScoped);
      setSelectedCustomerIds((prev) => prev.filter((id) => scopedIds.has(id)));
    } catch (error) {
      console.error('Failed to load customers:', error);
      setAvailableCustomers([]);
      setSelectedCustomerIds([]);
    } finally {
      setLoadingCustomers(false);
    }
  };

  const loadNotes = async () => {
    if (!accountId) return;
    setLoadingNotes(true);
    try {
      const notes = await getAllAccountNotes(accountId);
      setAvailableNotes(notes);
    } catch (error) {
      console.error('Failed to load notes:', error);
      setAvailableNotes([]);
    } finally {
      setLoadingNotes(false);
    }
  };

  const toggleNote = (noteId: number) => {
    setSelectedNoteIds((prev) =>
      prev.includes(noteId) ? prev.filter((id) => id !== noteId) : [...prev, noteId]
    );
  };

  const togglePerson = (personId: number) => {
    setSelectedPersonIds((prev) =>
      prev.includes(personId) ? prev.filter((id) => id !== personId) : [...prev, personId]
    );
  };

  const toggleCustomer = (customerId: number) => {
    setSelectedCustomerIds((prev) =>
      prev.includes(customerId) ? prev.filter((id) => id !== customerId) : [...prev, customerId]
    );
  };

  const handleRewrite = async () => {
    if (!description.trim() || isRewriting) return;
    setIsRewriting(true);
    setRewriteModelUsed(null);
    try {
      const response = await rewriteNote(
        description,
        accountId,
        undefined, // no note_id for action items
        title || undefined,
        undefined, // no tags
        selectedPersonIds.length > 0 ? selectedPersonIds : undefined,
        targetLanguage
      );
      setRewrittenContent(response.rewritten_content);
      setEditableRewrittenContent(response.rewritten_content);
      setShowRewritePreview(true);
      setRewriteModelUsed(response.model_used || null);
    } catch (error) {
      console.error('Failed to rewrite description:', error);
      setErrorMessage('Failed to rewrite description.');
    } finally {
      setIsRewriting(false);
    }
  };

  const handleApplyRewrite = () => {
    setShowApplyConfirm(true);
  };

  const confirmApplyRewrite = () => {
    if (editableRewrittenContent) {
      setRewriteUndo(makeUndoEntry(description, editableRewrittenContent));
      setShowRewriteChanges(false);
      setDescription(editableRewrittenContent);
      setRewrittenContent(null);
      setEditableRewrittenContent('');
      setShowRewritePreview(false);
      setShowApplyConfirm(false);
      setRewriteModelUsed(null);
    }
  };

  // Undo the applied rewrite; edits made after applying are only discarded after a confirm.
  const handleUndoRewrite = async () => {
    if (!rewriteUndo) return;
    if (undoNeedsConfirmation(rewriteUndo, description) && !(await confirmDialog({ title: 'Discard your changes?', message: 'You changed the text after applying the rewrite. Undo and discard those changes?', confirmLabel: 'Undo rewrite' }))) return;
    setDescription(undoResult(rewriteUndo));
    setRewriteUndo(null);
  };

  const handleCancelRewrite = () => {
    setRewrittenContent(null);
    setEditableRewrittenContent('');
    setShowRewritePreview(false);
    setShowApplyConfirm(false);
    setRewriteModelUsed(null);
  };

  const handleGenerateTitle = async () => {
    if (!description.trim() || isGeneratingTitle) return;
    setIsGeneratingTitle(true);
    try {
      const response = await generateTitle(description, 60, targetLanguage);
      setTitle(response.title);
    } catch (error) {
      console.error('Failed to generate title:', error);
      setErrorMessage('Failed to generate title.');
    } finally {
      setIsGeneratingTitle(false);
    }
  };

  // Status icon helpers (same as ActionItemCard)
  const getStatusIcon = (status: ActionItemStatus) => {
    switch (status) {
      case 'completed':
        return <CheckCircle2 className="w-5 h-5" />;
      case 'in_progress':
        return <Clock className="w-5 h-5" />;
      case 'cancelled':
        return <XCircle className="w-5 h-5" />;
      default:
        return <Circle className="w-5 h-5" />;
    }
  };

  const getStatusColor = (status: ActionItemStatus) => {
    switch (status) {
      case 'completed':
        return 'bg-success-light text-success-dark border-success hover:bg-success-light';
      case 'in_progress':
        return 'bg-info-light text-info-dark border-info hover:bg-info-light';
      case 'cancelled':
        return 'bg-gray-50 text-gray-500 border-gray-200 hover:bg-gray-100';
      default:
        return 'bg-apple-gray-50 text-apple-gray-700 border-apple-gray-200 hover:bg-apple-gray-100';
    }
  };

  // Only for a saved completion: a status just clicked to completed has no date until it is saved
  const completedText = completedLabel({ status: item?.status ?? 'open', completed_at: item?.completed_at });

  const cycleStatus = () => {
    const nextStatus: ActionItemStatus =
      status === 'open'
        ? 'in_progress'
        : status === 'in_progress'
        ? 'completed'
        : status === 'completed'
        ? 'cancelled'
        : 'open';
    setStatus(nextStatus);
  };

  const handleArchiveToggle = async () => {
    if (!item || archiving) return;
    setArchiving(true);
    setErrorMessage(null);
    try {
      const updated = archived ? await unarchiveActionItem(item.id) : await archiveActionItem(item.id);
      setArchived(updated.is_archived ?? !archived);
      setArchiveInfo({ archived_by: updated.archived_by, archived_at: updated.archived_at });
      await onArchiveChange?.(updated);
    } catch (error) {
      console.error('Failed to toggle archive status:', error);
      setErrorMessage('Failed to change the archive status.');
    } finally {
      setArchiving(false);
    }
  };

  const handleSave = async (closeAfterSave: boolean = false) => {
    if (!title.trim()) {
      setErrorMessage('Title is required.');
      return;
    }
    const timeError = dueDate ? dueTimesError(dueMode, dueTime, dueEndTime) : null;
    if (timeError) {
      setErrorMessage(timeError);
      return;
    }
    // No account chosen → general activity on the default account.
    const targetAccountId = accountId || defaultAccount?.id;
    if (!targetAccountId) {
      setErrorMessage('Could not resolve the default account for a general activity.');
      return;
    }

    setLoading(true);
    setErrorMessage(null);
    try {
      const saved = await onSave(withExpectedUpdatedAt({
        account_id: targetAccountId,
        note_ids: selectedNoteIds.length > 0 ? selectedNoteIds : undefined,
        title: title.trim(),
        description: description.trim() || undefined,
        status,
        assigned_person_ids: selectedPersonIds.length > 0 ? selectedPersonIds : undefined,
        customer_ids: selectedCustomerIds.length > 0 ? selectedCustomerIds : undefined,
        due_date: dueDate || null,  // null clears an existing date
        include_in_calendar: inCalendar,
        ...(dueDate ? dueTimesFor(dueMode, dueTime, dueEndTime) : { due_time: null, due_end_time: null }),
      }, item ? lockBaseRef.current : null));
      // The next save of this open editor builds on what was just stored.
      lockBaseRef.current = item ? ((saved as { updated_at?: string } | undefined)?.updated_at ?? null) : null;
      setSavedState(formState);
      if (closeAfterSave) {
        onClose();
      }
    } catch (error) {
      const conflict = parseEditConflict<ActionItem>(error);
      if (conflict) {
        setEditConflict(conflict);
        return;
      }
      setErrorMessage('Failed to save action item.');
    } finally {
      setLoading(false);
    }
  };

  const dialogClose = useDialogClose({
    dirty: isDirty,
    onClose,
    onSave: () => handleSave(true),
    onEscape: () => {
      if (showAccountPopup) { setShowAccountPopup(false); return true; }
      if (showNotesPopup) { setShowNotesPopup(false); return true; }
      if (showRewritePreview) { handleCancelRewrite(); return true; }
      return false;
    },
  });

  const dialogs = (
    <>
    {editConflict && (
      <ModalDialog
        title={EDIT_CONFLICT_TITLE}
        message={EDIT_CONFLICT_MESSAGE}
        confirmLabel="Keep my version"
        onConfirm={overwriteAfterConflict}
        secondaryLabel="Reload"
        onSecondary={reloadAfterConflict}
        cancelLabel="Cancel"
        onCancel={() => setEditConflict(null)}
      />
    )}
    {dialogClose.confirming && (
      <UnsavedChangesDialog
        onSaveAndClose={dialogClose.saveAndClose}
        onDiscard={dialogClose.discard}
        onKeepEditing={dialogClose.keepEditing}
      />
    )}

    {previewNoteId !== null && (
      <NotePreviewDialog
        noteId={previewNoteId}
        assigned={selectedNoteIds.includes(previewNoteId)}
        onAssign={() => setSelectedNoteIds((prev) => (prev.includes(previewNoteId) ? prev : [...prev, previewNoteId]))}
        onUnassign={() => setSelectedNoteIds((prev) => prev.filter((id) => id !== previewNoteId))}
        onClose={() => setPreviewNoteId(null)}
        accountName={accounts.find((a) => a.id === accountId)?.name}
        position={previewIds.length > 1 ? { index: previewIds.indexOf(previewNoteId), total: previewIds.length } : undefined}
        onPrevious={previewIds.indexOf(previewNoteId) > 0 ? () => setPreviewNoteId(previewIds[previewIds.indexOf(previewNoteId) - 1]) : undefined}
        onNext={previewIds.indexOf(previewNoteId) < previewIds.length - 1 ? () => setPreviewNoteId(previewIds[previewIds.indexOf(previewNoteId) + 1]) : undefined}
      />
    )}

    {/* Apply Rewrite Confirmation Dialog */}
    {showApplyConfirm && (
      <>
        <div role="presentation"
          className="fixed inset-0 bg-black bg-opacity-25 z-50"
          onClick={() => setShowApplyConfirm(false)}
        />
        <div className="fixed left-1/2 top-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 w-[400px] rounded-lg shadow-xl border border-apple-gray-200 p-6" style={{ backgroundColor: 'var(--color-bg-primary)' }}>
          <h3 className="text-lg font-semibold text-apple-gray-900 mb-2">Apply AI Rewrite?</h3>
          <p className="text-sm text-apple-gray-600 mb-4">
            This will replace the current description with the AI-rewritten version. You can still edit it before saving.
          </p>
          <div className="flex justify-end gap-3">
            <button
              onClick={() => setShowApplyConfirm(false)}
              className="px-4 py-2 text-sm font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 transition-colors"
            >
              Cancel
            </button>
            <button
              onClick={confirmApplyRewrite}
              className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-md hover:bg-primary-hover transition-colors"
            >
              Apply
            </button>
          </div>
        </div>
      </>
    )}
    </>
  );

  const confirmDelete = showDeleteConfirm && item && onDelete && (
    <ModalDialog
      title="Delete Action Item"
      message="Are you sure you want to delete this action item? This action cannot be undone."
      confirmLabel="Delete"
      cancelLabel="Cancel"
      onConfirm={() => {
        setShowDeleteConfirm(false);
        void onDelete(item.id);
      }}
      onCancel={() => setShowDeleteConfirm(false)}
    />
  );

  if (bubble) {
    return (
      <>
        <BubbleActionItemEditor
          s={{
            item, accounts, allowNoAccount, defaultAccount, accountId, setAccountId,
            title, setTitle, description, setDescription, isGeneratingTitle, onGenerateTitle: handleGenerateTitle,
            isRewriting, onRewrite: handleRewrite, targetLanguage, setTargetLanguage, rewriteModelUsed, showRewritePreview,
            editableRewrittenContent, setEditableRewrittenContent, showRewriteRenderedPreview, setShowRewriteRenderedPreview,
            showRewriteChanges, setShowRewriteChanges, rewriteUndo, onUndoRewrite: handleUndoRewrite, onKeepRewrite: () => setRewriteUndo(null),
            onApplyRewrite: handleApplyRewrite, onCancelRewrite: handleCancelRewrite, productHighlights,
            status, setStatus, completedText, archived, archiveInfo, archiving, onArchiveToggle: handleArchiveToggle,
            onDelete: item && onDelete ? () => setShowDeleteConfirm(true) : undefined,
            dueDate, setDueDate, allDay, setAllDay, dueTime, setDueTime, dueEndTime, setDueEndTime, inCalendar, setInCalendar,
            availablePersons, loadingPersons, selectedPersonIds, setSelectedPersonIds, togglePerson,
            availableCustomers, loadingCustomers, selectedCustomerIds, toggleCustomer,
            availableNotes, loadingNotes, selectedNoteIds, toggleNote, onPreviewNote: setPreviewNoteId,
            loading, isDirty, errorMessage, onSave: (close) => { void handleSave(close); }, requestClose: dialogClose.requestClose,
          }}
        />
        {dialogs}
        {confirmDelete}
      </>
    );
  }

  return (
    <div role="presentation" className="modal-backdrop" onClick={dialogClose.requestClose}>
      <div role="presentation" className="modal-content max-w-6xl act-editor" onClick={(e) => e.stopPropagation()}>
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-xl font-semibold text-apple-gray-900">
            {item ? 'Edit Action Item' : 'New Action Item'}
            {archived && (
              <span className="ml-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-600 text-xs font-medium align-middle">
                <Archive className="w-3 h-3" />
                {archivedLabel(archiveInfo)}
              </span>
            )}
          </h2>
          <button
            onClick={dialogClose.requestClose}
            className="p-1.5 hover:bg-apple-gray-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>

        {errorMessage && (
          <div className="mb-3 p-2 bg-error-light border border-error rounded-md text-xs text-error-dark">
            {errorMessage}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_22rem] gap-5">
        <div className="space-y-3 min-w-0">
          {/* Account Selector with Search Popup */}
          <div className="relative">
            <label className="block text-xs font-medium text-apple-gray-700 mb-1">
              Account
            </label>
            <button
              type="button"
              onClick={() => setShowAccountPopup(true)}
              className="w-full text-left px-3 py-1.5 rounded-lg border border-apple-gray-300 hover:border-apple-gray-400 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all text-xs bg-surface"
            >
              {!accountId || accountId === defaultAccount?.id ? (
                <div className="flex items-center gap-2 text-apple-gray-700">
                  <div className="p-1.5 rounded bg-apple-gray-100">
                    <Globe className="w-4 h-4 text-apple-gray-500" />
                  </div>
                  <span>No account · general activity</span>
                </div>
              ) : (() => {
                const account = accounts.find(a => a.id === accountId);
                if (!account) return 'Select account...';
                const brand = getAccountBrand(account);
                return (
                  <div className="flex items-center gap-2">
                    <div
                      className="p-1.5 rounded"
                      style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined }}
                    >
                      <brand.Icon
                        className="w-4 h-4"
                        style={{ color: brand.iconColor || brand.bgColor || undefined }}
                      />
                    </div>
                    <span>{account.name}</span>
                  </div>
                );
              })()}
            </button>
            
            {/* Account Selection Popup */}
            {showAccountPopup && (
              <>
                {/* Backdrop */}
                <div role="presentation"
                  className="fixed inset-0 bg-black bg-opacity-25 z-40"
                  onClick={() => setShowAccountPopup(false)}
                />
                {/* Popup */}
                <div className="fixed left-1/2 top-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 w-[500px] rounded-lg shadow-xl border border-apple-gray-200 max-h-[600px] flex flex-col" style={{ backgroundColor: 'var(--color-bg-primary)' }}>
                  <div className="p-4 border-b border-apple-gray-200">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-sm font-semibold text-apple-gray-900">Select Account</h4>
                      <button
                        onClick={() => setShowAccountPopup(false)}
                        className="text-apple-gray-500 hover:text-apple-gray-700"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    {/* Search */}
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
                      <input
                        type="text"
                        className="w-full pl-10 pr-4 py-2 rounded-lg border border-apple-gray-300 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all text-sm"
                        value={accountSearchQuery}
                        onChange={(e) => setAccountSearchQuery(e.target.value)}
                        placeholder="Search accounts..."
                        autoFocus
                      />
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-2">
                    {allowNoAccount && (
                    <button
                      onClick={() => {
                        setAccountId(defaultAccount?.id ?? 0);
                        setShowAccountPopup(false);
                        setAccountSearchQuery('');
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-3 mb-1 ${
                        !accountId || accountId === defaultAccount?.id
                          ? 'bg-primary text-white'
                          : 'hover:bg-apple-gray-100 text-apple-gray-700'
                      }`}
                    >
                      <div className="p-1.5 rounded flex-shrink-0 bg-apple-gray-100">
                        <Globe className="w-4 h-4 text-apple-gray-500" />
                      </div>
                      <span className="flex-1">No account · general activity</span>
                    </button>
                    )}
                    {accounts
                      .filter(account => account.id !== defaultAccount?.id)
                      .filter(account =>
                        account.name.toLowerCase().includes(accountSearchQuery.toLowerCase())
                      )
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map(account => {
                        const brand = getAccountBrand(account);
                        return (
                          <button
                            key={account.id}
                            onClick={() => {
                              setAccountId(account.id);
                              setShowAccountPopup(false);
                              setAccountSearchQuery('');
                            }}
                            className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-3 ${
                              accountId === account.id
                                ? 'bg-primary text-white'
                                : 'hover:bg-apple-gray-100 text-apple-gray-700'
                            }`}
                          >
                            <div
                              className="p-1.5 rounded flex-shrink-0"
                              style={{
                                backgroundColor: accountId === account.id
                                  ? 'rgba(255, 255, 255, 0.2)'
                                  : (brand.bgColor ? `${brand.bgColor}20` : undefined)
                              }}
                            >
                              <brand.Icon
                                className="w-4 h-4"
                                style={{
                                  color: accountId === account.id
                                    ? 'white'
                                    : (brand.iconColor || brand.bgColor || undefined)
                                }}
                              />
                            </div>
                            <span className="flex-1">{account.name}</span>
                          </button>
                        );
                      })}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Notes Selector with Search Popup */}
          <div className="relative">
            <label className="block text-xs font-medium text-apple-gray-700 mb-1">
              Assign to Notes (optional)
              {loadingNotes && <span className="ml-2 text-[10px] text-apple-gray-400">(Loading...)</span>}
            </label>
            
            {/* Selected Notes */}
            {selectedNoteIds.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-1.5">
                {selectedNoteIds.map((noteId) => {
                  const note = availableNotes.find((n) => n.id === noteId);
                  return (
                    <span key={noteId} className="px-2 py-0.5 rounded-full text-[10px] bg-black text-white flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPreviewNoteId(noteId)}
                        className="flex items-center gap-1 hover:underline text-left"
                        title="Preview this note"
                      >
                        <FileText className="w-3 h-3" />
                        {note ? note.title : `Note #${noteId}`}
                      </button>
                      <button type="button" onClick={() => toggleNote(noteId)} className="hover:text-red-300" title="Remove from this activity" aria-label="Unassign note">
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
            
            {/* Button to open popup */}
            <button
              type="button"
              onClick={() => setShowNotesPopup(true)}
              className="w-full text-left px-3 py-1.5 rounded-lg border border-apple-gray-300 hover:border-apple-gray-400 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all text-xs bg-surface flex items-center justify-between"
            >
              <span className="text-apple-gray-600">
                {selectedNoteIds.length > 0
                  ? `${selectedNoteIds.length} note${selectedNoteIds.length > 1 ? 's' : ''} selected`
                  : 'Select notes...'}
              </span>
              <Plus className="w-4 h-4 text-apple-gray-400" />
            </button>
            
            {/* Notes Selection Popup */}
            {showNotesPopup && (
              <>
                {/* Backdrop */}
                <div role="presentation"
                  className="fixed inset-0 bg-black bg-opacity-25 z-40"
                  onClick={() => setShowNotesPopup(false)}
                />
                {/* Popup */}
                <div className="fixed left-1/2 top-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 w-[600px] rounded-lg shadow-xl border border-apple-gray-200 max-h-[600px] flex flex-col" style={{ backgroundColor: 'var(--color-bg-primary)' }}>
                  <div className="p-4 border-b border-apple-gray-200">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-sm font-semibold text-apple-gray-900">Select Notes</h4>
                      <button
                        onClick={() => setShowNotesPopup(false)}
                        className="text-apple-gray-500 hover:text-apple-gray-700"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    {/* Search */}
                    <div className="relative">
                      <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
                      <input
                        type="text"
                        className="w-full pl-10 pr-4 py-2 rounded-lg border border-apple-gray-300 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all text-sm"
                        value={notesSearchQuery}
                        onChange={(e) => setNotesSearchQuery(e.target.value)}
                        placeholder="Search notes by title or content..."
                        autoFocus
                      />
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-2">
                    {availableNotes.length === 0 && !loadingNotes ? (
                      <div className="p-4 text-center text-sm text-apple-gray-500">
                        No notes available for this account
                      </div>
                    ) : (
                      availableNotes
                        .filter(note => {
                          const query = notesSearchQuery.toLowerCase();
                          return note.title.toLowerCase().includes(query) ||
                                 (note.content && note.content.toLowerCase().includes(query));
                        })
                        .map((note) => {
                          const isSelected = selectedNoteIds.includes(note.id);
                          return (
                            <div
                              key={note.id}
                              className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors mb-1 flex items-start gap-3 ${
                                isSelected ? 'bg-primary text-white' : 'hover:bg-apple-gray-100 text-apple-gray-700'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onChange={() => toggleNote(note.id)}
                                className="mt-1 flex-shrink-0"
                                aria-label={isSelected ? `Unassign ${note.title}` : `Assign ${note.title}`}
                              />
                              <button
                                type="button"
                                onClick={() => setPreviewNoteId(note.id)}
                                className="flex-1 min-w-0 text-left"
                                title="Preview this note"
                              >
                                <div className="flex items-start gap-3">
                                  <FileText className={`w-4 h-4 flex-shrink-0 mt-0.5 ${isSelected ? 'text-white' : 'text-apple-gray-400'}`} />
                                  <div className="flex-1 min-w-0">
                                    <div className={`font-medium truncate ${isSelected ? 'text-white' : 'text-apple-gray-900'}`}>
                                      {note.title}
                                    </div>
                                    {note.content && (
                                      <div className={`text-xs line-clamp-2 mt-1 ${isSelected ? 'text-blue-100' : 'text-apple-gray-500'}`}>
                                        {note.content.substring(0, 150)}...
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </button>
                            </div>
                          );
                        })
                    )}
                  </div>
                  <div className="p-3 border-t border-apple-gray-200 flex justify-end">
                    <button
                      onClick={() => {
                        setShowNotesPopup(false);
                        setNotesSearchQuery('');
                      }}
                      className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-md hover:bg-primary-hover transition-colors"
                    >
                      Done
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-apple-gray-700">
                Title *
              </label>
              <AiModelPill feature="title" />
            </div>
            <div className="relative">
              <input
                type="text"
                className="input text-xs pr-20 py-1.5"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Action item title..."
                required
              />
              <button
                type="button"
                onClick={handleGenerateTitle}
                disabled={!description.trim() || isGeneratingTitle}
                className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-1 px-2 py-1 text-xs font-medium text-primary hover:text-primary-hover hover:bg-info-light rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                title="Generate title from description using AI"
              >
                <Sparkles className="w-3 h-3" />
                {isGeneratingTitle ? <AiBubbles label="Generating" /> : 'Generate'}
              </button>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-apple-gray-700">
                Description
              </label>
              <div className="flex items-center gap-1.5">
                {rewriteModelUsed && (
                  <span className="text-xs px-2 py-1 rounded bg-success-light text-success-dark border border-success">
                    {rewriteModelUsed}
                  </span>
                )}
                {!showRewritePreview && (
                  <button
                    type="button"
                    onClick={() => setShowRawDescription(!showRawDescription)}
                    className={`px-2 py-1 rounded text-xs transition-colors flex items-center gap-1 ${
                      showRawDescription
                        ? 'bg-techsales-light text-techsales-dark hover:bg-techsales-light'
                        : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                    }`}
                    title="Toggle raw text view - See markdown formatting (**, ```, etc.)"
                  >
                    <FileText className="w-3 h-3" />
                    <span>{showRawDescription ? 'Preview' : 'Raw'}</span>
                  </button>
                )}
                <BxSelect
                  value={targetLanguage}
                  onChange={(e) => setTargetLanguage(e.target.value as 'auto' | 'de' | 'en')}
                  className="text-xs px-2 py-1 rounded border border-apple-gray-300 focus:outline-none focus:ring-2 focus:ring-primary"
                  title="Target language for AI rewrite"
                >
                  <option value="auto">Auto</option>
                  <option value="de">German</option>
                  <option value="en">English</option>
                </BxSelect>
                <VoiceRecorder
                  variant="compact"
                  noteId={null}
                  accountId={accountId || 0}
                  place="the description"
                  onTranscribed={() => undefined}
                  onInsertText={(text) => setDescription((current) => appendTranscript(current, text))}
                />
                <button
                  type="button"
                  onClick={handleRewrite}
                  disabled={isRewriting || !description.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed bg-primary text-white hover:bg-primary-hover"
                  title="AI Rewrite Description"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${isRewriting ? 'animate-pulse' : ''}`} />
                  {isRewriting ? <><AiBubbles label="Rewriting" />Rewriting</> : 'AI Rewrite'}
                </button>
                <AiModelPill feature="rewrite" />
                {item && (
                  <button
                    type="button"
                    onClick={handleArchiveToggle}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-apple-gray-700 rounded-lg border border-apple-gray-300 hover:bg-apple-gray-100 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    disabled={loading || archiving}
                    title={archived ? (archiveInfo.archived_by === 'auto' ? 'Restore this activity to the lists; it will not be auto-archived again' : 'Restore this activity to the lists') : 'Hide this activity from lists and counts (status stays as it is)'}
                  >
                    {archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                    {archived ? 'Unarchive' : 'Archive'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSave(false)}
                  disabled={loading || !title.trim() || !accountId}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed bg-success text-white hover:bg-success-hover"
                  title="Save without closing"
                >
                  {loading ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>
            
            {rewriteUndo && !showRewritePreview && (
              <div className="mb-2 flex items-center justify-between gap-2 p-2 bg-apple-blue-50 border border-apple-blue-200 rounded-lg" role="status">
                <span className="text-xs font-medium text-apple-blue-900">AI rewrite applied. Not saved yet.</span>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={handleUndoRewrite} className="px-2 py-1 text-xs font-medium bg-apple-blue-600 text-white rounded-md hover:bg-apple-blue-700 transition-colors">
                    Undo rewrite
                  </button>
                  <button type="button" onClick={() => setRewriteUndo(null)} className="px-2 py-1 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 transition-colors">
                    Keep
                  </button>
                </div>
              </div>
            )}
            {!showRewritePreview ? (
              showRawDescription ? (
                // Raw text view - editable textarea
                <SmartTextarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  onSave={() => {
                    if (!loading && title.trim()) void handleSave(false);
                  }}
                  placeholder="Additional details... (supports Markdown formatting)"
                  className="w-full border border-apple-gray-300 rounded-lg bg-gray-50 p-3 font-mono text-xs text-gray-800 whitespace-pre-wrap min-h-[400px] max-h-[65vh] resize-none overflow-y-auto focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
                />
              ) : (
                // Editor view
                <LexicalEditor
                  key={item?.id || 'new-action-item'}
                  value={description}
                  onChange={setDescription}
                  onSave={() => {
                    if (!loading && title.trim()) void handleSave(false);
                  }}
                  placeholder="Additional details... (supports Markdown formatting)"
                  className="input text-xs min-h-[400px] max-h-[65vh] overflow-y-auto"
                />
              )
            ) : (
              <div className="space-y-3">
                {/* Side-by-side comparison */}
                <div className="grid grid-cols-2 gap-3">
                  {/* Original */}
                  <div className="border border-apple-gray-200 rounded-lg overflow-hidden">
                    <div className="bg-apple-gray-100 px-3 py-2 border-b border-apple-gray-200">
                      <span className="text-xs font-semibold text-apple-gray-700">Original</span>
                    </div>
                    <div className="p-3 max-h-[300px] overflow-y-auto">
                      <div className="prose prose-sm max-w-none text-xs">
                        <style>{`
                          .product-highlight {
                            font-weight: bold;
                            color: var(--color-highlight-product);
                          }
                          .product-highlight-competitor {
                            font-weight: bold;
                            color: var(--color-highlight-competitor);
                          }
                          .email-highlight {
                            text-decoration: underline;
                            text-decoration-color: var(--color-highlight-email);
                            text-decoration-thickness: 2px;
                            text-underline-offset: 2px;
                          }
                          .link-highlight {
                            text-decoration: underline;
                            text-decoration-color: var(--color-highlight-product);
                            text-decoration-thickness: 2px;
                            text-underline-offset: 2px;
                          }
                          /* Make code blocks match text size */
                          .prose code {
                            font-size: 0.75rem !important;
                          }
                          .prose pre code {
                            font-size: 0.75rem !important;
                          }
                        `}</style>
                        <MarkdownView>
                          {(() => {
                            let processed = highlightProductNames(description, productHighlights);
                            processed = highlightDates(processed);
                            processed = highlightEmails(processed);
                            processed = highlightLinks(processed);
                            return processed;
                          })()}
                        </MarkdownView>
                      </div>
                    </div>
                  </div>
                  
                  {/* Rewritten (Editable) */}
                  <div className="border border-apple-gray-200 rounded-lg overflow-hidden">
                    <div className="bg-info-light px-3 py-2 border-b border-info flex items-center justify-between">
                      <span className="text-xs font-semibold text-info-dark">AI Rewritten (Editable)</span>
                      <button
                        type="button"
                        onClick={() => setShowRewriteRenderedPreview(!showRewriteRenderedPreview)}
                        className="text-xs text-info hover:text-blue-800 flex items-center gap-1"
                      >
                        {showRewriteRenderedPreview ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                        {showRewriteRenderedPreview ? 'Edit' : 'Preview'}
                      </button>
                    </div>
                    <div className="p-3 max-h-[300px] overflow-y-auto">
                      {showRewriteRenderedPreview ? (
                        <div className="prose prose-sm max-w-none text-xs">
                          <style>{`
                            .product-highlight {
                              font-weight: bold;
                              color: var(--color-highlight-product);
                            }
                            .product-highlight-competitor {
                              font-weight: bold;
                              color: var(--color-highlight-competitor);
                            }
                            .email-highlight {
                              text-decoration: underline;
                              text-decoration-color: var(--color-highlight-email);
                              text-decoration-thickness: 2px;
                              text-underline-offset: 2px;
                            }
                            .link-highlight {
                              text-decoration: underline;
                              text-decoration-color: var(--color-highlight-product);
                              text-decoration-thickness: 2px;
                              text-underline-offset: 2px;
                            }
                            /* Make code blocks match text size */
                            .prose code {
                              font-size: 0.75rem !important;
                            }
                            .prose pre code {
                              font-size: 0.75rem !important;
                            }
                          `}</style>
                          <MarkdownView
                            components={{
                              code: ({ children, className }) => {
                                const isBlock = className?.includes('language-');
                                let content = children;
                                if (typeof children === 'string') {
                                  content = children.replace(/^\n+|\n+$/g, '');
                                }
                                if (isBlock) {
                                  return (
                                    <code className={`${className} font-mono text-gray-900`} style={{ fontSize: '11px', lineHeight: '1.6' }}>
                                      {content}
                                    </code>
                                  );
                                }
                                return (
                                  <code className="bg-gray-100 px-1.5 py-0.5 rounded font-mono text-gray-800" style={{ fontSize: '11px' }}>
                                    {content}
                                  </code>
                                );
                              },
                              pre: ({ children }) => (
                                <pre className="bg-gray-100 border border-gray-300 rounded-md overflow-x-auto mb-2 p-2 font-mono" style={{ fontSize: '11px', lineHeight: '1.6' }}>
                                  {children}
                                </pre>
                              ),
                            }}
                          >
                            {(() => {
                              let processed = highlightProductNames(editableRewrittenContent, productHighlights);
                              processed = highlightDates(processed);
                              processed = highlightEmails(processed);
                              processed = highlightLinks(processed);
                              return processed;
                            })()}
                          </MarkdownView>
                        </div>
                      ) : (
                        <SmartTextarea
                          autoGrow={false}
                          className="w-full h-full min-h-[250px] text-sm font-mono border-0 focus:outline-none resize-none p-2"
                          value={editableRewrittenContent}
                          onChange={(e) => setEditableRewrittenContent(e.target.value)}
                          placeholder="Edit the AI-rewritten content before applying..."
                        />
                      )}
                    </div>
                  </div>
                </div>
                
                {showRewriteChanges && <RewriteDiffView before={description} after={editableRewrittenContent} />}

                {/* Action Buttons */}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRewriteChanges(!showRewriteChanges)}
                    aria-pressed={showRewriteChanges}
                    className="px-3 py-1.5 text-sm font-medium border border-apple-gray-300 text-apple-gray-700 rounded-md hover:bg-apple-gray-100 transition-colors"
                  >
                    {showRewriteChanges ? 'Hide changes' : 'Show changes'}
                  </button>
                  <button
                    type="button"
                    onClick={handleCancelRewrite}
                    className="px-3 py-1.5 text-sm font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyRewrite}
                    className="px-3 py-1.5 text-sm font-medium bg-primary text-white rounded-md hover:bg-primary-hover transition-colors"
                  >
                    Apply Rewrite
                  </button>
                </div>
              </div>
            )}
          </div>

        </div>

        <aside className="act-editor-side space-y-4 min-w-0 lg:border-l lg:border-apple-gray-100 lg:pl-5">
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-apple-gray-700 mb-1">
                Status
              </label>
              {bubble && (
                <div className="act-status-seg" role="group" aria-label="Status">
                  {([['open', 'Open'], ['in_progress', 'In progress'], ['completed', 'Completed'], ['cancelled', 'Cancelled']] as const).map(([v, l]) => (
                    <button key={v} type="button" aria-pressed={status === v} className={status === v ? 'is-on' : ''} onClick={() => setStatus(v)}>{l}</button>
                  ))}
                </div>
              )}
              {!bubble && <button
                type="button"
                onClick={cycleStatus}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border-2 transition-colors flex items-center gap-2 ${getStatusColor(status)}`}
                title="Click to cycle through statuses"
              >
                {getStatusIcon(status)}
                <span className="capitalize">{status.replace('_', ' ')}</span>
              </button>}
              {item && status === 'completed' && completedText && (
                <p className="text-[11px] text-apple-gray-500 mt-1">{completedText}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-apple-gray-700 mb-1">
                Due Date
              </label>
              <input
                type="date"
                className="input text-xs py-1.5"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {quickDates().map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() => setDueDate(q.value)}
                    className={`px-2 py-0.5 rounded-full text-[11px] border transition-colors ${
                      dueDate === q.value ? 'bg-primary text-white border-primary' : 'border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-100'
                    }`}
                  >
                    {q.label}
                  </button>
                ))}
                {dueDate && (
                  <button type="button" onClick={() => setDueDate('')} className="px-2 py-0.5 rounded-full text-[11px] text-apple-gray-500 hover:underline">
                    Clear
                  </button>
                )}
              </div>
              {dueDate && (
                <div className="mt-2 space-y-1.5">
                  <label className="flex items-center gap-2 text-xs text-apple-gray-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={allDay}
                      onChange={(e) => {
                        const on = e.target.checked;
                        setAllDay(on);
                        if (!on && !dueTime) {
                          setDueTime('09:00');
                          setDueEndTime(addMinutes('09:00', 60));
                        }
                      }}
                    />
                    All day <span className="text-apple-gray-400">(busy 08:00–20:00 in the calendar)</span>
                  </label>
                  {!allDay && (
                    <div className="flex items-center gap-1.5">
                      <BxSelect
                        className="input text-xs py-1.5"
                        value={dueTime}
                        onChange={(e) => {
                          setDueEndTime(shiftEnd(dueTime, dueEndTime, e.target.value));
                          setDueTime(e.target.value);
                        }}
                        aria-label="Start time"
                      >
                        {startOptions(dueTime).map((t) => (
                          <option key={t} value={t}>{t}</option>
                        ))}
                      </BxSelect>
                      <span className="text-xs text-apple-gray-500">to</span>
                      <BxSelect
                        className="input text-xs py-1.5"
                        value={dueEndTime}
                        onChange={(e) => setDueEndTime(e.target.value)}
                        aria-label="End time"
                      >
                        {endOptions(dueTime, dueEndTime).map((o) => (
                          <option key={o.value} value={o.value}>{o.label}</option>
                        ))}
                      </BxSelect>
                    </div>
                  )}
                  <label className="flex items-center gap-2 text-xs text-apple-gray-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={inCalendar}
                      onChange={(e) => setInCalendar(e.target.checked)}
                      className="rounded border-apple-gray-300"
                      data-testid="include-in-calendar"
                    />
                    Show in my calendar
                  </label>
                  <p className="text-[11px] text-apple-gray-500" data-testid="due-summary">{dueSummary(dueDate, allDay, dueTime, dueEndTime)}</p>
                  {dueTimesError(dueMode, dueTime, dueEndTime) && (
                    <p className="text-[11px] text-red-600">{dueTimesError(dueMode, dueTime, dueEndTime)}</p>
                  )}
                </div>
              )}
              <ActivityCalendarBox activityId={item?.id ?? null} hasDueDate={!!dueDate} inCalendar={inCalendar} />
            </div>
          </div>

          <PersonAssigner
            persons={availablePersons}
            selectedIds={selectedPersonIds}
            loading={loadingPersons}
            onToggle={togglePerson}
          />

          <div>
            <label className="block text-sm font-medium text-apple-gray-700 mb-2">
              Customer Contacts (optional)
              {loadingCustomers && <span className="ml-2 text-xs text-apple-gray-400">(Loading...)</span>}
            </label>

            {availableCustomers.length === 0 && !loadingCustomers ? (
              <div className="p-3 text-sm text-apple-gray-500 border border-apple-gray-200 rounded-lg">
                No customer contacts available
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {/* Selected customers first (bigger, on the left) */}
                {availableCustomers
                  .filter((customer) => selectedCustomerIds.includes(customer.id))
                  .map((customer) => (
                    <button
                      key={customer.id}
                      type="button"
                      onClick={() => toggleCustomer(customer.id)}
                      className="px-2 py-1 rounded-lg border-2 transition-all text-left bg-primary border-primary text-white hover:bg-primary-hover hover:border-primary-hover"
                      title={customer.title || customer.name}
                    >
                      <div className="flex items-center gap-1.5">
                        <Building2 className="w-3 h-3 flex-shrink-0 text-white" />
                        <span className="max-w-[12rem] truncate text-[11px] font-medium text-white">
                          {customer.name}
                        </span>
                        <X className="w-3 h-3 text-white" />
                      </div>
                    </button>
                  ))}

                {/* Unselected customers (smaller, on the right) */}
                {availableCustomers
                  .filter((customer) => !selectedCustomerIds.includes(customer.id))
                  .map((customer) => (
                    <button
                      key={customer.id}
                      type="button"
                      onClick={() => toggleCustomer(customer.id)}
                      className="px-1.5 py-0.5 rounded-lg border-2 transition-all text-left bg-info-light border-info text-blue-900 hover:bg-info-light hover:border-blue-400"
                      title={customer.title || customer.name}
                    >
                      <div className="flex items-center gap-1">
                        <Building2 className="w-2.5 h-2.5 flex-shrink-0 text-info" />
                        <span className="max-w-[10rem] truncate text-[10px] font-medium">{customer.name}</span>
                      </div>
                    </button>
                  ))}
              </div>
            )}
          </div>
        </aside>
        </div>

        <div className="flex justify-end gap-3 mt-4">
          <button
            onClick={dialogClose.requestClose}
            className="px-3 py-1.5 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={loading}
          >
            Cancel
          </button>
          <button
            onClick={() => handleSave(true)}
            className="px-3 py-1.5 text-xs font-medium bg-black text-white rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            disabled={loading || !title.trim() || !accountId}
          >
            {loading ? 'Saving...' : 'Save & Close'}
          </button>
        </div>
        
        {dialogs}
      </div>
    </div>
  );
}

export default ActionItemEditor;
