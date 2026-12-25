import { pastelAvatar, isDarkMode } from '../../utils/bubbleAvatar';
import { useState, useEffect, useRef } from 'react';
import { useTaskTicks } from '../../hooks/useTaskTicks';
import { useElementWidth } from '../../hooks/useElementWidth';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import AiStopButton from '../common/AiStopButton';
import { Edit, Copy, Sparkles, Trash2, Calendar, Clock, MapPin, Database, MoreHorizontal, Users, Handshake, FileText, StickyNote, MapPinned, RefreshCw, Network, GitBranch, History, Archive, ArchiveRestore, ShieldAlert, Eye, EyeOff, Mail, ListPlus, FileDown, GitMerge, ArrowRightLeft, Pin, PinOff, type LucideIcon } from 'lucide-react';
import MarkdownView from '../common/MarkdownView';
import MdLink from '../common/MdLink';
import { getActionItems } from '../../services/api';
import { getNoteLinks } from '../../services/api/note-links.api';
import { relationFor } from '../../utils/lineage';
import { deleteNote, restoreDeletedNotes, summarizeNoteStream, getAccounts, regenerateNoteEmbedding, archiveNote, unarchiveNote, markNoteSensitive, unmarkNoteSensitive, setNotePinned, getAISettings, createActionItem, updateActionItem } from '../../services/api';
import { suggestActivityFromNote, type ActivityDraft } from '../../services/api/ai-operations.api';
import { ActionItemEditor } from '../common/lazyModals';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import NotebookDialog from '../connections/NotebookDialog';
import NotebookMenuItem from '../connections/NotebookMenuItem';
import PromptSelector from '../common/PromptSelector';
import { SummaryContext } from './AttachmentAiInfo';
import AiBubbles from '../common/AiBubbles';
import AiInlineError from '../common/AiInlineError';
import { useAiStatus } from '../../hooks/useAiStatus';
import { refreshAiActivity } from '../../hooks/useAiActivity';
import { describeAiError, type AiErrorInfo } from '../../utils/health/aiStatus';
import type { ContextAttachment } from '../../services/api/ai-operations.api';
import { getAccountBrand } from '../../utils/account';
import { wrapAccountNamesWithBlur } from '../../utils/account';
import { MaskedText } from '../common/MaskedText';
import { useNavigate } from 'react-router-dom';
import NoteViewer from '../notes/NoteViewer';
import OpportunityPage from '../opportunities/OpportunityPage';
import { NoteDependencyViewer } from '../common/lazyModals';
import LineageModal from '../notes/LineageModal';
import NoteVersionHistory from '../notes/NoteVersionHistory';
import NoteMergeSheet from '../notes/NoteMergeSheet';
import NoteMoveDialog from './NoteMoveDialog';
import ModalDialog from '../common/ModalDialog';
import MilvusDataModal from '../dev-tools/MilvusDataModal';
import type { Note, Account, MeetingType } from '../../types';
import { pickSaveTarget } from '../../utils/saveFile';
import { clearActiveNote, setActiveNote } from '../../utils/agent/activeNote';
import { pdfFileName } from '../../utils/notePdf/blocks';
import { showToast } from '../common/Toast';
import { showUndoToast } from '../common/UndoToast';
import NoteGoalChips from '../goals/NoteGoalChips';
import { useEscapeClose } from '../../hooks/useDialogClose';

// Note-type taxonomy. Legacy 'online' value maps to 'customer';
// 'onsite' (On-site Customer) is its own type and shows LOCATION.
type NoteType = 'customer' | 'onsite' | 'email' | 'partner' | 'internal' | 'generic';

const normalizeNoteType = (type?: string): NoteType | undefined => {
  if (!type) return undefined;
  if (type === 'online' || type === 'customer') return 'customer';
  if (type === 'onsite') return 'onsite';
  if (type === 'email') return 'email';
  if (type === 'partner') return 'partner';
  if (type === 'internal') return 'internal';
  if (type === 'generic') return 'generic';
  return undefined;
};

// Label + meeting-type color tokens per note type. Full class strings are
// spelled out so Tailwind's JIT keeps them (no dynamic interpolation).
const NOTE_TYPE_META: Record<
  NoteType,
  { label: string; badge: string; Icon: LucideIcon }
> = {
  customer: { label: 'Customer', badge: 'bg-meeting-customer-light text-meeting-customer-dark border border-meeting-customer', Icon: Users },
  onsite: { label: 'On-site Customer', badge: 'bg-meeting-onsite-light text-meeting-onsite-dark border border-meeting-onsite', Icon: MapPinned },
  email: { label: 'E-Mail', badge: 'bg-meeting-email-light text-meeting-email-dark border border-meeting-email', Icon: Mail },
  partner: { label: 'Partner', badge: 'bg-meeting-partner-light text-meeting-partner-dark border border-meeting-partner', Icon: Handshake },
  internal: { label: 'Internal', badge: 'bg-meeting-internal-light text-meeting-internal-dark border border-meeting-internal', Icon: FileText },
  generic: { label: 'Generic', badge: 'bg-meeting-generic-light text-meeting-generic-dark border border-meeting-generic', Icon: StickyNote },
};

interface NoteContentPanelProps {
  note: Note | null;
  account: Account | null;
  maskAccountNames: boolean;
  onEdit: (note: Note) => void;
  onDuplicate: (note: Note) => void;
  onNoteUpdate: (note: Note) => void;
  onNoteDeleted?: () => void;
  /** A note this panel had deleted is back (Undo). */
  onNoteRestored?: () => void;
  onNavigateToActivity?: (activityId: number) => void;
  /** Open an opportunity in the workspace instead of leaving for its page (used by the layout's context tiles). */
  onOpenOpportunity?: (id: number) => void;
  /** When set, this opportunity is shown in place of the note; the context tiles stay. */
  opportunityView?: { opportunityId: number; onClose: () => void } | null;
  /** When provided by a parent layout (e.g. Bento with collapsed side panel),
   *  this summary is shown immediately without the user needing to click Sparkles. */
  inlineSummary?: string | null;
}

/** The menu hangs under its button; in a narrow or short note it moves right and scrolls, so the note does not cut it off. */
function keepInNote(menu: HTMLDivElement | null) {
  const note = menu?.closest('[data-note-root]')?.getBoundingClientRect();
  if (!menu || !note) return;
  const box = menu.getBoundingClientRect();
  if (box.left < note.left + 8) menu.style.right = `${box.left - note.left - 8}px`;
  menu.style.maxHeight = `${Math.max(160, note.bottom - box.top - 8)}px`;
  menu.style.overflowY = 'auto';
}

function NoteContentPanel({
  note,
  account,
  maskAccountNames,
  onEdit,
  onDuplicate,
  onNoteUpdate,
  onNoteDeleted,
  onNoteRestored,
  onNavigateToActivity,
  opportunityView,
  inlineSummary,
}: NoteContentPanelProps) {
  const headerRef = useRef<HTMLDivElement>(null);
  const headerWidth = useElementWidth(headerRef, note?.id);
  /** Very narrow (rail open at 1280 px): the type badge and prompt picker give way, the same info is in the rail and the More menu. */
  const tightHeader = headerWidth > 0 && headerWidth < 520;
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const summaryRequest = useCancelableRequest();
  const draftRequest = useCancelableRequest();
  // what the summary box showed before the running summary started: a stop puts it back
  const summaryBefore = useRef<{ summary: string | null; show: boolean; context: ContextAttachment[] } | null>(null);
  const featureEnabled = useFeatureFlags();
  const [isDraftingActivity, setIsDraftingActivity] = useState(false);
  const [activityDraft, setActivityDraft] = useState<ActivityDraft | null>(null);
  // After the first save the draft becomes a real item; later saves update it instead of duplicating.
  const [draftSavedId, setDraftSavedId] = useState<number | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [aiError, setAiError] = useState<AiErrorInfo | null>(null);
  const aiStatus = useAiStatus();
  const [showSummary, setShowSummary] = useState(false);
  const [summaryContext, setSummaryContext] = useState<ContextAttachment[]>([]);
  const [chatModel, setChatModel] = useState<string | null>(null);
  const [showMilvusData, setShowMilvusData] = useState(false);
  const [showGraphView, setShowGraphView] = useState(false);
  const [showLineageModal, setShowLineageModal] = useState(false);
  const navigate = useNavigate();
  const [showVersionHistory, setShowVersionHistory] = useState(false);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  useEscapeClose(() => setShowMoreMenu(false), showMoreMenu);
  const [showMerge, setShowMerge] = useState(false);
  const [showNotebook, setShowNotebook] = useState(false);
  const [showMove, setShowMove] = useState(false);
  const [isRegeneratingEmbedding, setIsRegeneratingEmbedding] = useState(false);
  const [isArchiving, setIsArchiving] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const taskTicks = useTaskTicks(note, onNoteUpdate);
  const [isPinning, setIsPinning] = useState(false);
  const [isTogglingSensitive, setIsTogglingSensitive] = useState(false);
  // Session-only reveal for sensitive notes. Defaults to masked, resets on
  // note change, and is NEVER persisted.
  const [revealed, setRevealed] = useState(false);

  // Load chat model name once on mount
  useEffect(() => {
    getAISettings().then((s) => setChatModel(s.chat_model)).catch(() => {});
  }, []);

  // Sync inlineSummary from parent (e.g. Bento collapsed side panel)
  useEffect(() => {
    if (inlineSummary) {
      setSummary(inlineSummary);
      setShowSummary(true);
    }
  }, [inlineSummary]);

  // Clear summary when note changes and load accounts
  useEffect(() => {
    setSummary(inlineSummary ?? null);
    setShowSummary(!!inlineSummary);
    setRevealed(false);
    setSummaryContext([]);

    const loadAccounts = async () => {
      try {
        const data = await getAccounts();
        setAccounts(data);
      } catch (error) {
        console.error('Failed to load accounts:', error);
      }
    };
    
    loadAccounts();
  }, [note?.id]);

  const handleDelete = async () => {
    if (!note) return;
    const noteId = note.id;
    const toBin = featureEnabled('recently_deleted');
    setIsDeleting(true);
    try {
      await deleteNote(noteId, toBin ? 'bin' : 'gone');
      setShowDeleteDialog(false);
      if (toBin) {
        showUndoToast({
          message: 'Note deleted. Find it in Settings, Archive, Recently deleted.',
          onUndo: async () => {
            try {
              if ((await restoreDeletedNotes([noteId])).ok === 0) throw new Error('not in Recently deleted');
              onNoteRestored?.();
            } catch (error) {
              console.error('Failed to restore note:', error);
              showToast('Could not restore the note. Look in Settings, Archive, Recently deleted.', 'error');
            }
          },
        });
      }
      // Notify parent that note was deleted
      if (onNoteDeleted) {
        onNoteDeleted();
      }
    } catch (error) {
      console.error('Failed to delete note:', error);
      setShowDeleteDialog(false);
      showToast('Could not delete this note. Please try again — if it keeps failing, check the server logs.', 'error');
    } finally {
      setIsDeleting(false);
    }
  };

  // Tell the assistant which note is open, so it can offer "Bubble with this note?" (id, title and account only).
  useEffect(() => {
    if (!note) return;
    setActiveNote({ id: note.id, title: note.title, accountName: account?.name });
    return () => clearActiveNote(note.id);
  }, [note?.id, note?.title, account?.name]);

  // Let other surfaces (Bento AI Summary card) follow the reveal state of a sensitive note.
  useEffect(() => {
    if (note) window.dispatchEvent(new CustomEvent('note-reveal-changed', { detail: { noteId: note.id, revealed } }));
  }, [note?.id, revealed]);

  // AI draft: opens the activity editor prefilled from this note — never saves silently.
  const handleDraftActivity = async () => {
    if (!note || isDraftingActivity) return;
    setIsDraftingActivity(true);
    window.dispatchEvent(new CustomEvent('note-draft-activity-state', { detail: { noteId: note.id, drafting: true } }));
    try {
      setActivityDraft(await suggestActivityFromNote(note.id, draftRequest.start()));
    } catch (error) {
      if (isAiStopped(error)) return; // stopped by the user: no draft, no error
      console.error('Failed to draft activity:', error);
      setAiError(describeAiError(error, 'draft an activity from this note'));
      refreshAiActivity();
    } finally {
      setIsDraftingActivity(false);
      window.dispatchEvent(new CustomEvent('note-draft-activity-state', { detail: { noteId: note.id, drafting: false } }));
    }
  };

  // Other surfaces (e.g. the Bento AI Summary tile) can request the same draft.
  useEffect(() => {
    const onRequest = (e: Event) => {
      if (note && (e as CustomEvent).detail?.noteId === note.id) handleDraftActivity();
    };
    window.addEventListener('note-draft-activity', onRequest);
    return () => window.removeEventListener('note-draft-activity', onRequest);
  });

  // A stopped summary leaves the box as it was before (the earlier summary, or closed).
  const restoreSummary = () => {
    const before = summaryBefore.current;
    summaryBefore.current = null;
    setSummary(before?.summary ?? null);
    setShowSummary(before?.show ?? false);
    setSummaryContext(before?.context ?? []);
    setIsSummarizing(false);
  };
  const stopSummary = () => { summaryRequest.stop(); restoreSummary(); };

  const handleSummarize = async () => {
    if (!note || !account) return;
    if (isSummarizing) { stopSummary(); return; } // second click stops it
    setIsSummarizing(true);
    setAiError(null);
    summaryBefore.current = { summary, show: showSummary, context: summaryContext };
    const signal = summaryRequest.start();
    try {
      setSummary('');
      setShowSummary(true);
      const { done: response } = await summarizeNoteStream(note.id, account.id, { signal, onToken: (_p, text) => setSummary(text) });
      setSummary(response.summary);
      setSummaryContext(response.context_attachments ?? []);
      // Broadcast so the Bento AI Summary tile (and any listener) can show it in
      // its blue box, even when summarize is triggered from this note toolbar.
      window.dispatchEvent(new CustomEvent('note-summary-generated', { detail: { noteId: note.id, summary: response.summary, context: response.context_attachments ?? [] } }));
    } catch (error) {
      if (isAiStopped(error)) { if (!signal.aborted) restoreSummary(); return; } // stopped here or from the AI indicator
      console.error('Failed to summarize note:', error);
      setAiError(describeAiError(error, 'summarize this note'));
      refreshAiActivity();
    } finally {
      if (!signal.aborted) setIsSummarizing(false);
    }
  };

  const handleRegenerateEmbedding = async () => {
    if (!note || isRegeneratingEmbedding) return;
    setIsRegeneratingEmbedding(true);
    try {
      const updatedNote = await regenerateNoteEmbedding(note.id);
      // Add delay to ensure spinner is visible
      setTimeout(() => {
        setIsRegeneratingEmbedding(false);
        // Notify parent of the update
        if (updatedNote) {
          onNoteUpdate(updatedNote);
        }
      }, 500);
    } catch (error) {
      console.error('Failed to regenerate embedding:', error);
      setIsRegeneratingEmbedding(false);
    }
  };

  /** Export the open note (text, metadata, activities, linked notes) as a PDF file. Runs in the browser. */
  const handleExportPdf = async () => {
    if (!note || isExportingPdf) return;
    setShowMoreMenu(false);
    // Ask where to save first: the browser only opens the dialog right after the click.
    const target = await pickSaveTarget(pdfFileName(note.title, note.id), 'PDF document', 'application/pdf', '.pdf');
    if (!target) return; // cancelled
    setIsExportingPdf(true);
    try {
      const [activities, links, { exportNotePdf }] = await Promise.all([
        getActionItems({ note_id: note.id }),
        getNoteLinks(note.id),
        import('../../utils/notePdf/notePdf'),
      ]);
      await exportNotePdf(
        {
          title: note.title,
          content: note.content,
          accountName: account?.name,
          meetingType: note.meeting_type,
          createdAt: note.created_at,
          updatedAt: note.updated_at,
          tags: note.tags,
          people: note.assigned_persons?.map((p) => p.name),
          customers: note.assigned_customers?.map((c) => c.name),
          isSensitive: note.is_sensitive,
          revealed,
          activities: activities.map((a) => ({
            title: a.title,
            status: a.status,
            dueDate: a.due_date,
            owners: a.assigned_persons?.map((p) => p.name),
          })),
          links: links.map((l) => {
            const isSource = l.source_note_id === note.id;
            return {
              relation: relationFor(l.link_type, isSource),
              title: (isSource ? l.target_note_title : l.source_note_title) || `Note ${isSource ? l.target_note_id : l.source_note_id}`,
            };
          }),
        },
        note.id,
        target,
      );
    } catch (error) {
      console.error('Failed to export PDF:', error);
      showToast('Could not create the PDF. Please try again.', 'error');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const handleArchiveToggle = async () => {
    if (!note || isArchiving) return;
    setIsArchiving(true);
    const wasArchived = note.is_archived ?? false;
    const noteId = note.id;
    try {
      const updatedNote = wasArchived
        ? await unarchiveNote(noteId)
        : await archiveNote(noteId);
      
      // Notify parent of the update
      if (updatedNote) {
        onNoteUpdate(updatedNote);
      }
      setShowMoreMenu(false);
      if (wasArchived) {
        showToast('Note restored.', 'success');
      } else {
        // Archiving is reversible: say what happened and offer Undo (the note leaves the list at once).
        showUndoToast({
          message: 'Note archived. Find it under Archived at the end of the notes list.',
          onUndo: async () => {
            try {
              const restored = await unarchiveNote(noteId);
              if (restored) onNoteUpdate(restored);
            } catch (error) {
              console.error('Failed to restore note:', error);
              showToast('Could not restore the note.', 'error');
            }
          },
        });
      }
    } catch (error) {
      console.error('Failed to toggle archive status:', error);
      showToast(wasArchived ? 'Could not restore the note.' : 'Could not archive the note.', 'error');
    } finally {
      setIsArchiving(false);
    }
  };

  const handlePinToggle = async () => {
    if (!note || isPinning) return;
    setIsPinning(true);
    try {
      onNoteUpdate(await setNotePinned(note.id, !note.is_pinned));
      setShowMoreMenu(false);
    } catch {
      showToast(note.is_pinned ? 'The note could not be unpinned.' : 'The note could not be pinned.', 'error');
    } finally {
      setIsPinning(false);
    }
  };

  const handleSensitiveToggle = async () => {
    if (!note || isTogglingSensitive) return;
    setIsTogglingSensitive(true);
    try {
      const updated = (note.is_sensitive ?? false)
        ? await unmarkNoteSensitive(note.id)
        : await markNoteSensitive(note.id);

      if (updated) {
        onNoteUpdate(updated);
      }
      setShowMoreMenu(false);
    } catch (error) {
      console.error('Failed to toggle sensitive status:', error);
    } finally {
      setIsTogglingSensitive(false);
    }
  };

  const formatDateTime = (value?: string) => {
    if (!value) return '';
    const hasTimezone = /[zZ]|[+\-]\d{2}:?\d{2}$/.test(value);
    const normalized = hasTimezone ? value : `${value.replace(' ', 'T')}Z`;
    return new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(normalized));
  };

  const formatDate = (value?: string) => {
    if (!value) return '';
    return new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    }).format(new Date(`${value}T00:00:00Z`));
  };

  if (!note || !account) {
    return (
      <div className="flex-1 bg-surface flex items-center justify-center">
        <div className="text-center text-apple-gray-500 p-8">
          <div className="mb-4">
            <svg
              className="w-16 h-16 mx-auto text-apple-gray-300"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
              />
            </svg>
          </div>
          <p className="text-lg font-medium mb-2">No note selected</p>
          <p className="text-sm">Select a note from the list to view its content</p>
        </div>
      </div>
    );
  }

  // Get account brand color for header background
  const brand = getAccountBrand(account);
  const bgColorMatch = brand.bg.match(/bg-\[([^\]]+)\]/);
  const bgColor = bgColorMatch ? bgColorMatch[1] : '#f1f5f9';
  const transparentBg = `rgba(${parseInt(bgColor.slice(1, 3), 16)}, ${parseInt(bgColor.slice(3, 5), 16)}, ${parseInt(bgColor.slice(5, 7), 16)}, 0.1)`;

  // Resolve note-type to the new taxonomy (maps legacy online/onsite -> customer)
  const noteType = normalizeNoteType(note.meeting_type as MeetingType | string);
  const noteTypeMeta = noteType ? NOTE_TYPE_META[noteType] : undefined;

  return (
    <div className="flex-1 flex overflow-hidden bg-surface" data-note-root>
      {opportunityView ? (
        <OpportunityPage key={opportunityView.opportunityId} embedded backLabel="Back to note" {...opportunityView} />
      ) : (
      <div className="flex-1 flex flex-col overflow-hidden min-w-0" data-note-col>
      {/* Modern Header - Clean and Compact */}
      <div className="border-b border-apple-gray-200 bg-surface" data-note-header ref={headerRef}>
        {/* Title Bar with Background */}
        <div
          className="px-6 py-3"
          style={{ backgroundColor: transparentBg }}
        >
          <div className="flex items-center justify-between gap-4">
            {/* Title (with gold sensitive shield prepended when flagged) */}
            <div className="flex items-center gap-1.5 flex-1 min-w-0">
              {note.is_sensitive && (
                <><ShieldAlert className="w-4 h-4 text-amber-500 flex-shrink-0" aria-hidden="true" /><span className="sr-only">Sensitive note</span></>
              )}
              <h2
                className="text-lg font-semibold text-apple-gray-900 flex-1 truncate"
              >
                <MaskedText text={note.title} accounts={accounts} maskEnabled={maskAccountNames} />
              </h2>
            </div>

            {/* Prominent Note-Type Badge - primary place the user sees the type */}
            {noteTypeMeta && !tightHeader && (() => {
              const { label, badge, Icon } = noteTypeMeta;
              return (
                <div
                  className={`flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold flex-shrink-0 ${badge}`}
                  title={`${label} note`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{label}</span>
                </div>
              );
            })()}

            <span className="bx-noteid">Note #{note.id}</span>

            {/* Primary Actions - Icon Only */}
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button data-ai-control
                onClick={handleSummarize}
                className={`p-2 rounded-lg transition-colors ${
                  isSummarizing
                    ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-sm'
                    : note.embedding_ready
                    ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white hover:from-blue-700 hover:to-blue-800 shadow-sm'
                    : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                }`}
                title={isSummarizing ? 'Generating summary… click to stop' : aiStatus.state === 'down' ? 'AI Summarize (Ollama is offline)' : note.embedding_ready ? "AI Summarize" : "AI Summarize (no embeddings)"}
                data-ai-down={aiStatus.state === 'down' ? 'true' : undefined}
              >
                <Sparkles className={`w-4 h-4${isSummarizing ? ' ai-spinning' : ''}`} />
              </button>
              {!tightHeader && <PromptSelector application="summary" variant="icon" />}
              {featureEnabled('ai_activity_from_note') && !tightHeader && (
              <button data-ai-control
                onClick={handleDraftActivity}
                disabled={isDraftingActivity}
                className={`p-2 rounded-lg transition-colors ${
                  isDraftingActivity
                    ? 'bg-emerald-600 text-white cursor-not-allowed shadow-sm'
                    : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-emerald-100 hover:text-emerald-700'
                }`}
                title={isDraftingActivity ? 'Drafting activity…' : 'Create activity from this note (AI draft)'}
              >
                {isDraftingActivity ? <AiBubbles className="w-4 h-4 justify-center" /> : <ListPlus className="w-4 h-4" />}
              </button>
              )}
              {isDraftingActivity && <AiStopButton compact onStop={draftRequest.stop} label="Stop drafting the activity" />}
              {note.is_sensitive && (
                <button
                  onClick={() => setRevealed((v) => !v)}
                  className={`p-2 rounded-lg transition-colors ${
                    revealed
                      ? 'bg-amber-500 text-white hover:bg-amber-600 shadow-sm'
                      : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                  }`}
                  title={revealed ? 'Hide sensitive content' : 'Reveal sensitive content'}
                >
                  {revealed ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              )}
              <button
                onClick={() => onEdit(note)}
                className="p-2 bg-gradient-to-r from-gray-800 to-gray-900 text-white hover:from-gray-900 hover:to-black rounded-lg shadow-sm transition-all"
                title="Edit note"
              >
                <Edit className="w-4 h-4" />
              </button>
              
              {/* More Menu */}
              <div className="relative">
                <button
                  onClick={() => setShowMoreMenu(!showMoreMenu)}
                  className="p-2 bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200 rounded-lg transition-colors"
                  title="More actions"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                
                {showMoreMenu && (
                  <>
                    <div role="presentation"
                      className="fixed inset-0 z-10"
                      onClick={() => setShowMoreMenu(false)}
                    />
                    <div ref={keepInNote} className="absolute right-0 mt-1 w-48 rounded-lg shadow-lg border border-apple-gray-200 py-1 z-20" style={{ backgroundColor: 'var(--color-bg-primary)' }}>
                      {tightHeader && featureEnabled('ai_activity_from_note') && (
                        <button data-ai-control
                          onClick={() => { handleDraftActivity(); setShowMoreMenu(false); }}
                          disabled={isDraftingActivity}
                          className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2 disabled:opacity-50"
                        >
                          <ListPlus className="w-4 h-4" />
                          Activity from this note
                        </button>
                      )}
                      <button
                        onClick={handlePinToggle}
                        disabled={isPinning}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {note.is_pinned ? <PinOff className="w-4 h-4" /> : <Pin className="w-4 h-4" />}
                        {note.is_pinned ? 'Unpin' : 'Pin to top'}
                      </button>
                      <button
                        onClick={() => {
                          onDuplicate(note);
                          setShowMoreMenu(false);
                        }}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2"
                      >
                        <Copy className="w-4 h-4" />
                        Duplicate
                      </button>
                      <button
                        onClick={() => {
                          handleRegenerateEmbedding();
                          setShowMoreMenu(false);
                        }}
                        disabled={isRegeneratingEmbedding}
                        data-vector-control
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <RefreshCw className={`w-4 h-4 ${isRegeneratingEmbedding ? 'animate-spin' : ''}`} />
                        {isRegeneratingEmbedding ? 'Regenerating...' : 'Regenerate Embedding'}
                      </button>
                      <button
                        onClick={() => {
                          setShowGraphView(true);
                          setShowMoreMenu(false);
                        }}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2"
                      >
                        <Network className="w-4 h-4" />
                        Dependencies
                      </button>
                      <button
                        onClick={() => {
                          setShowLineageModal(true);
                          setShowMoreMenu(false);
                        }}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2"
                      >
                        <GitBranch className="w-4 h-4" />
                        Lineage graph
                      </button>
                      <button
                        onClick={handleExportPdf}
                        disabled={isExportingPdf}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <FileDown className="w-4 h-4" />
                        {isExportingPdf ? 'Creating PDF...' : 'Export as PDF'}
                      </button>
                      <NotebookMenuItem hidden={!!note.is_sensitive || !!note.is_archived} onOpen={() => { setShowNotebook(true); setShowMoreMenu(false); }} />
                      <button
                        onClick={() => {
                          setShowVersionHistory(true);
                          setShowMoreMenu(false);
                        }}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2"
                      >
                        <History className="w-4 h-4" />
                        Version History
                      </button>
                      <button
                        onClick={() => {
                          setShowMilvusData(true);
                          setShowMoreMenu(false);
                        }}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2"
                      >
                        <Database className="w-4 h-4" />
                        Milvus Data
                      </button>
                      <div className="border-t border-apple-gray-200 my-1" />
                      <button
                        onClick={() => { setShowMerge(true); setShowMoreMenu(false); }}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2"
                      >
                        <GitMerge className="w-4 h-4" />
                        Merge with…
                      </button>
                      <button
                        onClick={() => { setShowMove(true); setShowMoreMenu(false); }}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2"
                      >
                        <ArrowRightLeft className="w-4 h-4" />
                        Move to account…
                      </button>
                      <button
                        onClick={handleArchiveToggle}
                        disabled={isArchiving}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        {(note.is_archived ?? false) ? (
                          <>
                            <ArchiveRestore className="w-4 h-4" />
                            Unarchive
                          </>
                        ) : (
                          <>
                            <Archive className="w-4 h-4" />
                            Archive
                          </>
                        )}
                      </button>
                      <button
                        onClick={handleSensitiveToggle}
                        disabled={isTogglingSensitive}
                        className="w-full px-4 py-2 text-left text-sm text-apple-gray-700 hover:bg-apple-gray-50 flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <ShieldAlert className={`w-4 h-4 ${(note.is_sensitive ?? false) ? 'text-amber-500' : ''}`} />
                        {(note.is_sensitive ?? false) ? 'Remove sensitive' : 'Mark sensitive'}
                      </button>
                      <button
                        onClick={() => {
                          setShowMoreMenu(false);
                          // Recently deleted: reversible, so no question but an Undo
                          if (featureEnabled('recently_deleted')) void handleDelete();
                          else setShowDeleteDialog(true);
                        }}
                        className="w-full px-4 py-2 text-left text-sm text-error hover:bg-error-light flex items-center gap-2"
                      >
                        <Trash2 className="w-4 h-4" />
                        Delete
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Metadata Row - Compact */}
        <div className="px-6 py-2 flex items-center justify-between text-xs text-apple-gray-600 bg-apple-gray-50">
          {/* Left: Meeting Type, Date, Location */}
          <div className="flex items-center gap-3 flex-wrap">
            <span className="font-mono text-apple-gray-500">#{note.id}</span>

            {note.due_date && (
              <div className="flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                <span>{formatDate(note.due_date)}</span>
              </div>
            )}

            {noteType === 'onsite' && note.location_city && (
              <div className="flex items-center gap-1">
                <MapPin className="w-3 h-3" />
                <span>{note.location_city}</span>
              </div>
            )}
          </div>
          
        </div>

        {/* Timestamps Row - Very Compact */}
        <div className="px-6 py-1.5 flex items-center gap-4 text-[10px] text-apple-gray-500 bg-surface border-t border-apple-gray-100">
          <div className="flex items-center gap-1">
            <Clock className="w-2.5 h-2.5" />
            <span>Created {formatDateTime(note.created_at)}</span>
          </div>
          {note.updated_at && note.updated_at !== note.created_at && (
            <div className="flex items-center gap-1">
              <Clock className="w-2.5 h-2.5" />
              <span>Updated {formatDateTime(note.updated_at)}</span>
            </div>
          )}
        </div>
      </div>

      {/* Note Content - Scrollable */}
      <div className="flex-1 overflow-y-auto" data-note-scroll>
        {(() => {
          const ini = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
          const team = note.assigned_persons ?? [];
          const cust = note.assigned_customers ?? [];
          const names = cust.map((c) => c.name);
          const dateStr = note.due_date ? new Date(note.due_date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
          const indexed = note.embedding_status === 'indexed' || (!note.embedding_status && note.embedding_ready);
          return (
            <div className="bx-nhead">
              <div className="bx-nmeta">
                {dateStr && <span>{dateStr}</span>}
                {(() => {
                  // Last edit, when it is a different moment than the creation (DD.MM.YYYY, HH:MM)
                  // the API sends UTC without a zone: read it as UTC so the local time is right
                  const utc = (v?: string | null) => (v ? new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`) : null);
                  const up = utc(note.updated_at);
                  const cr = utc(note.created_at);
                  if (!up || Number.isNaN(up.getTime()) || (cr && Math.abs(up.getTime() - cr.getTime()) < 60_000)) return null;
                  const p2 = (n: number) => String(n).padStart(2, '0');
                  const label = `${p2(up.getDate())}.${p2(up.getMonth() + 1)}.${up.getFullYear()} ${p2(up.getHours())}:${p2(up.getMinutes())}`;
                  return <span className="bx-updated" title={`Last edited ${label}`}>updated {label}</span>;
                })()}
                {indexed && <span className="bx-idx" data-vector-control><i />indexed</span>}
              </div>
              <h1
                className="bx-ntitle"
              >
                <MaskedText text={note.title} accounts={accounts} maskEnabled={maskAccountNames} />
              </h1>
              {(team.length > 0 || names.length > 0) && (
                <div className="bx-nwith">
                  <span className="bx-nstack">
                    {[...team, ...cust].slice(0, 3).map((x, k) => (
                      <span key={`${k}-${x.id}`} className="bx-nav" style={pastelAvatar(x.name, isDarkMode())}>{ini(x.name)}</span>
                    ))}
                    {team.length + cust.length > 3 && <span className="bx-nav bx-nav-more">+{team.length + cust.length - 3}</span>}
                  </span>
                  {names.length > 0 && (
                    <span>with {names.map((n, k) => (<span key={n}>{k > 0 ? (k === names.length - 1 ? ' and ' : ', ') : ''}<b>{n}</b></span>))}</span>
                  )}
                </div>
              )}
            </div>
          );
        })()}
        {/* Yearly goals this note counts for (and the check that runs after a save) */}
        <NoteGoalChips noteId={note.id} version={note.updated_at} sourceTitle={note.title}
          year={Number(String(note.due_date || note.created_at || '').slice(0, 4)) || undefined} />
        {/* Running indicator. Same classes as the summary box below on purpose: the Bento
            layout hides that box (the summary tile shows its own bubbles instead). */}
        {isSummarizing && !summary && (
          <div className="mx-6 mt-4 mb-3 p-3 bg-apple-blue-50 rounded-lg border border-apple-blue-200 text-apple-blue-600">
            <div className="ai-wait-stack">
              <AiBubbles variant="field" label="Generating summary…" />
              <AiStopButton onStop={stopSummary} />
            </div>
          </div>
        )}
        {aiError && !isSummarizing && (
          <div className="mx-6 mt-4 mb-3">
            <AiInlineError error={aiError} onRetry={() => { setAiError(null); void handleSummarize(); }} />
          </div>
        )}
        {/* Summary Display - Inside scrollable area */}
        {showSummary && summary && (() => {
          // Apply account name masking to summary if enabled
          const processedSummary = maskAccountNames && accounts.length > 0
            ? wrapAccountNamesWithBlur(summary, accounts, maskAccountNames)
            : summary;
          
          return (
            <div className="mx-6 mt-4 mb-3 p-3 bg-apple-blue-50 rounded-lg border border-apple-blue-200">
              <div className="flex items-start justify-between gap-2 mb-1">
                <span className="text-xs font-semibold text-apple-blue-900 flex items-center gap-1.5">
                  AI Summary
                  {chatModel && (
                    <span className="font-normal text-apple-blue-600 opacity-75">· {chatModel}</span>
                  )}
                </span>
                {isSummarizing ? <AiStopButton onStop={stopSummary} /> : (
                <button
                  onClick={() => setShowSummary(false)}
                  className="text-apple-blue-700 hover:text-apple-blue-900 text-lg leading-none"
                  title="Close summary"
                >
                  ×
                </button>
                )}
              </div>
              <div className={`prose prose-xs max-w-none text-xs text-apple-blue-800 leading-relaxed${note.is_sensitive && !revealed ? ' blur-sm select-none' : ''}`}>
                <MarkdownView
                  components={{
                    h1: ({ children }) => <h3 className="text-sm font-bold mb-1 mt-2 text-apple-blue-900">{children}</h3>,
                    h2: ({ children }) => <h4 className="text-xs font-bold mb-1 mt-2 text-apple-blue-900">{children}</h4>,
                    h3: ({ children }) => <h4 className="text-xs font-bold mb-1 mt-2 text-apple-blue-900">{children}</h4>,
                    p: ({ children }) => <p className="mb-2 text-apple-blue-800">{children}</p>,
                    ul: ({ children }) => <ul className="list-disc list-inside mb-2 text-apple-blue-800">{children}</ul>,
                    ol: ({ children }) => <ol className="list-decimal list-inside mb-2 text-apple-blue-800">{children}</ol>,
                    li: ({ children }) => <li className="mb-1">{children}</li>,
                    strong: ({ children }) => <strong className="font-semibold text-apple-blue-900">{children}</strong>,
                    em: ({ children }) => <em className="italic">{children}</em>,
                    code: ({ children }) => <code className="bg-apple-blue-100 text-apple-blue-900 px-1 py-0.5 rounded text-xs">{children}</code>,
                    a: ({ children, href }) => (
                      <MdLink href={href} className="text-apple-blue-700 underline hover:text-apple-blue-900">
                        {children}
                      </MdLink>
                    ),
                  }}
                >
                  {processedSummary}
                </MarkdownView>
              </div>
              <SummaryContext items={summaryContext} blurred={!!note.is_sensitive && !revealed} />
            </div>
          );
        })()}
        
        <NoteViewer
          note={taskTicks.content === note.content ? note : { ...note, content: taskTicks.content }}
          onToggleTask={taskTicks.toggle}
          accountId={account.id}
          account={account}
          opportunities={account.salesforce_opportunities || []}
          maskAccountNames={maskAccountNames}
          masked={(note.is_sensitive ?? false) && !revealed}
          onEdit={() => onEdit(note)}
          onClose={() => {}} // Not used in panel view
          isInlineMode={true}
          onNavigateToActivity={onNavigateToActivity}
        />
      </div>
      </div>
      )}

      {/* Delete Confirmation Dialog */}
      {showNotebook && <NotebookDialog noteId={note.id} onClose={() => setShowNotebook(false)} />}
      {showMerge && note && (
        <NoteMergeSheet
          notes={[note]}
          pickFromAccountId={note.account_id}
          onClose={() => setShowMerge(false)}
          onMerged={result => {
            setShowMerge(false);
            onNoteUpdate(result.note);
            if (result.note.id !== note.id) navigate(`/?account=${result.note.account_id}&note=${result.note.id}`); // merged into another note: open that one
          }}
        />
      )}

      {showMove && note && account && (
        <NoteMoveDialog
          note={note}
          from={account}
          accounts={accounts}
          onClose={() => setShowMove(false)}
          onMoved={(moved, target) => { setShowMove(false); onNoteUpdate(moved); navigate(`/?account=${target.id}&note=${moved.id}`); }}
        />
      )}

      {showDeleteDialog && (
        <ModalDialog
          title="Delete Note"
          message={`Are you sure you want to delete "${note.title}"? This action cannot be undone.`}
          onConfirm={handleDelete}
          onCancel={() => setShowDeleteDialog(false)}
          confirmLabel={isDeleting ? 'Deleting...' : 'Delete'}
        />
      )}

      {/* Lineage graph modal (flow graph + activity deadlines) */}
      {showLineageModal && note && (
        <LineageModal
          noteId={note.id}
          onClose={() => setShowLineageModal(false)}
          onNavigateToNote={(noteId) => {
            setShowLineageModal(false);
            navigate(`/?account=${note.account_id}&note=${noteId}`);
          }}
          onNavigateToActivity={onNavigateToActivity ? (activityId) => { setShowLineageModal(false); onNavigateToActivity(activityId); } : undefined}
        />
      )}

      {/* Note Dependency Viewer Modal */}
      {showGraphView && note && (
        <NoteDependencyViewer
          note={note}
          opportunities={account?.salesforce_opportunities || []}
          onClose={() => setShowGraphView(false)}
          onNavigateToNote={(noteId) => {
            setShowGraphView(false);
            navigate(`/?account=${note.account_id}&note=${noteId}`);
          }}
          onNavigateToActivity={onNavigateToActivity}
        />
      )}

      {/* Version History Modal */}
      {showVersionHistory && note && (
        <NoteVersionHistory
          noteId={note.id}
          onClose={() => setShowVersionHistory(false)}
          onRestore={() => {
            // Reload the note after restore
            window.location.reload();
          }}
        />
      )}

      {/* AI activity draft — reviewed/edited here before anything is saved */}
      {activityDraft && (
        <ActionItemEditor
          item={null}
          draft={activityDraft}
          accounts={accounts}
          onSave={async (data) => {
            if (draftSavedId) {
              await updateActionItem(draftSavedId, data);
            } else {
              setDraftSavedId((await createActionItem(data)).id);
            }
            window.dispatchEvent(new CustomEvent('note-activity-created', { detail: { noteId: note?.id } }));
          }}
          onClose={() => { setActivityDraft(null); setDraftSavedId(null); }}
        />
      )}

      {/* Milvus Data Modal */}
      {showMilvusData && note && (
        <MilvusDataModal
          noteId={note.id}
          noteTitle={note.title}
          onClose={() => setShowMilvusData(false)}
        />
      )}
    </div>
  );
}

export default NoteContentPanel;
