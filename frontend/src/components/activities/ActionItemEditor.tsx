import { useState, useEffect, useRef } from 'react';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import { useDialogClose } from '../../hooks/useDialogClose';
import UnsavedChangesDialog from '../common/UnsavedChangesDialog';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import type { ActivityDraft } from '../../services/api/ai-operations.api';
import { makeUndoEntry, undoNeedsConfirmation, undoResult } from '../../utils/editor/rewriteUndo';
import type { RewriteUndoEntry } from '../../utils/editor/rewriteUndo';
import { getAllAccountNotes, getAccountPersons, getCustomers, rewriteNote, generateTitle, getDefaultActivityAccount, archiveActionItem, unarchiveActionItem } from '../../services/api';
import type { ActionItem, ActionItemStatus, Account, Person, Note, Customer } from '../../types';
import { DEFAULT_EVENT_MINUTES, addMinutes, completedLabel, dueTimesError, dueTimesFor } from './activityUtils';
import NotePreviewDialog from './NotePreviewDialog';
import type { ProductHighlight } from '../../utils/formatting';
import { getProductHighlights } from '../../services/api';
import ModalDialog from '../common/ModalDialog';
import { EDIT_CONFLICT_MESSAGE, EDIT_CONFLICT_TITLE, parseEditConflict, withExpectedUpdatedAt, type EditConflict } from '../../utils/editConflict';
import BubbleActionItemEditor from './BubbleActionItemEditor';
import { confirmDialog } from '../common/confirmDialog';

interface ActionItemEditorProps {
  item: ActionItem | null;
  /** Prefill for a NEW item (e.g. AI draft from a note). Ignored when editing `item`. */
  draft?: ActivityDraft | null;
  accounts: Account[];
  /** Status a NEW item starts with (the + of a board column). */
  defaultStatus?: ActionItemStatus;
  onSave: (data: {
    /** null = a general activity whose account does not exist yet. */
    account_id: number | null;
    note_ids?: number[];
    title: string;
    description?: string | null;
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
  /** Shows a Delete row for a saved activity; the caller deletes it and closes the editor. */
  onDelete?: (id: number) => void | Promise<void>;
}

/** Stands for the account of general activities while it does not exist: saving the first one creates it. */
const NEW_DEFAULT_ACCOUNT = -1;

function ActionItemEditor({ item, draft, accounts, defaultStatus, onSave, onClose, onArchiveChange, onDelete }: ActionItemEditorProps) {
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

  // Preview a note without changing the assignment; Assign / Unassign happen inside the preview.
  const [previewNoteId, setPreviewNoteId] = useState<number | null>(null);
  // Previous / Next walks the account's notes, plus assigned ones that are not in that list.
  const previewIds = [...availableNotes.map((n) => n.id), ...selectedNoteIds.filter((id) => !availableNotes.some((n) => n.id === id))];
  
  // AI Rewrite functionality
  const [isRewriting, setIsRewriting] = useState(false);
  const rewriteRequest = useCancelableRequest(); // the Stop button next to "Rewriting"
  const titleRequest = useCancelableRequest();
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
    getDefaultActivityAccount().then((a) => setDefaultAccount({ ...a, id: a.id ?? NEW_DEFAULT_ACCOUNT })).catch(() => setDefaultAccount(null));
  }, []);

  useEffect(() => {
    if (accountId > 0) {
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

  // Owners and contacts the activity already has are shown even when they are not on the account (any more)
  const withSaved = <T extends { id: number }>(list: T[], saved: T[] | undefined): T[] =>
    item && accountId === item.account_id ? [...list, ...(saved ?? []).filter((s) => !list.some((x) => x.id === s.id))] : list;

  const loadPersons = async () => {
    if (!accountId) return;
    setLoadingPersons(true);
    try {
      const accountScoped = withSaved(await getAccountPersons(accountId), item?.assigned_persons);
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
      const accountScoped = withSaved(await getCustomers({ account_id: accountId, limit: 500 }), item?.assigned_customers);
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

  // After a move to another account the lists drop who is not in it: only what the user removed here may empty the saved list
  const removed = useRef({ people: false, customers: false });
  const togglePerson = (personId: number) => {
    removed.current.people ||= selectedPersonIds.includes(personId);
    setSelectedPersonIds((prev) =>
      prev.includes(personId) ? prev.filter((id) => id !== personId) : [...prev, personId]
    );
  };

  const unassignAll = () => {
    removed.current.people = true;
    setSelectedPersonIds([]);
  };

  const toggleCustomer = (customerId: number) => {
    removed.current.customers ||= selectedCustomerIds.includes(customerId);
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
        accountId > 0 ? accountId : null, // a general activity before its account exists
        undefined, // no note_id for action items
        title || undefined,
        undefined, // no tags
        selectedPersonIds.length > 0 ? selectedPersonIds : undefined,
        targetLanguage,
        rewriteRequest.start()
      );
      setRewrittenContent(response.rewritten_content);
      setEditableRewrittenContent(response.rewritten_content);
      setShowRewritePreview(true);
      setRewriteModelUsed(response.model_used || null);
    } catch (error) {
      if (isAiStopped(error)) return; // stopped: the text stays as it was, no preview, no error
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
      const response = await generateTitle(description, 60, targetLanguage, titleRequest.start());
      setTitle(response.title);
    } catch (error) {
      if (isAiStopped(error)) return; // stopped: the title stays as it was
      console.error('Failed to generate title:', error);
      setErrorMessage('Failed to generate title.');
    } finally {
      setIsGeneratingTitle(false);
    }
  };

  // Only for a saved completion: a status just clicked to completed has no date until it is saved
  const completedText = completedLabel({ status: item?.status ?? 'open', completed_at: item?.completed_at });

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
        account_id: targetAccountId === NEW_DEFAULT_ACCOUNT ? null : targetAccountId,
        note_ids: selectedNoteIds,
        title: title.trim(),
        description: description.trim() || (item ? null : undefined),  // null clears a saved text
        status,
        assigned_person_ids: selectedPersonIds.length > 0 || removed.current.people ? selectedPersonIds : undefined,
        customer_ids: selectedCustomerIds.length > 0 || removed.current.customers ? selectedCustomerIds : undefined,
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
      // say why the server refused (for example a linked note of another account), not only that it failed
      const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setErrorMessage(typeof detail === 'string' && detail ? `The activity could not be saved: ${detail}` : 'Failed to save action item.');
    } finally {
      setLoading(false);
    }
  };

  const dialogClose = useDialogClose({
    dirty: isDirty,
    onClose,
    onSave: () => handleSave(true),
    onEscape: () => {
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

  return (
    <>
      <BubbleActionItemEditor
        s={{
          item, accounts, allowNoAccount, defaultAccount, accountId, setAccountId,
          title, setTitle, description, setDescription, isGeneratingTitle, onGenerateTitle: handleGenerateTitle,
          onStopTitle: () => { titleRequest.stop(); setIsGeneratingTitle(false); },
          isRewriting, onRewrite: handleRewrite, onStopRewrite: () => { rewriteRequest.stop(); setIsRewriting(false); }, targetLanguage, setTargetLanguage, rewriteModelUsed, showRewritePreview,
          editableRewrittenContent, setEditableRewrittenContent, showRewriteRenderedPreview, setShowRewriteRenderedPreview,
          showRewriteChanges, setShowRewriteChanges, rewriteUndo, onUndoRewrite: handleUndoRewrite, onKeepRewrite: () => setRewriteUndo(null),
          onApplyRewrite: handleApplyRewrite, onCancelRewrite: handleCancelRewrite, productHighlights,
          status, setStatus, completedText, archived, archiveInfo, archiving, onArchiveToggle: handleArchiveToggle,
          onDelete: item && onDelete ? () => setShowDeleteConfirm(true) : undefined,
          dueDate, setDueDate, allDay, setAllDay, dueTime, setDueTime, dueEndTime, setDueEndTime, inCalendar, setInCalendar,
          availablePersons, loadingPersons, selectedPersonIds, unassignAll, togglePerson,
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

export default ActionItemEditor;
