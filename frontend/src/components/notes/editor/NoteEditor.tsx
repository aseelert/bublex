/**
 * NoteEditor Component
 * ====================
 * 
 * Modal dialog for creating and editing notes with rich features.
 * Refactored into separate files for better maintainability and AI-assisted coding.
 * 
 * Related Files:
 *   - NoteEditorTypes.ts: Type definitions and constants
 *   - NoteEditorLogic.ts: Business logic and handlers
 */

import { useRef, useState, useEffect } from 'react';
import { X, RefreshCw, Sparkles, Check, X as XIcon, Eye, EyeOff, FileText, Building2, Handshake, Pencil, StickyNote, MapPin, AlertCircle, Paperclip, Download, Trash2, Plus, Users, Contact, Mail } from 'lucide-react';
import { getLinkIconInfo } from '../../../utils/ui';
import { uploadImage, getImageUrl, uploadFile, getNoteImages, setImageVectorize, setImageTranscript, getDownloadUrl, getFileText, deleteImage, type NoteImage } from '../../../services/api';

// File types accepted by the editor attachment uploader (mirrors the rail).
const EDITOR_FILE_ACCEPT = '.pdf,.docx,.pptx,.xlsx,.txt,.csv,.md,.html,.htm,.json,.vtt,.srt,image/*';
import { EDIT_CONFLICT_MESSAGE, EDIT_CONFLICT_TITLE } from '../../../utils/editConflict';
import ModalDialog from '../../common/ModalDialog';
import UnsavedChangesDialog from '../../common/UnsavedChangesDialog';
import { useDialogClose, useEscapeClose } from '../../../hooks/useDialogClose';
import RewriteDiffView from './RewriteDiffView';
import { diffLines, summarizeDiff } from '../../../utils/editor/textDiff';
import VoiceRecorder from '../VoiceRecorder';
import DuplicateWarningDialog from '../../common/DuplicateWarningDialog';
import DrawingCanvas from '../../common/DrawingCanvas';
import LexicalEditor from '../../ai/LexicalEditor';
import SmartTextarea from '../../common/SmartTextarea';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useNoteEditorLogic } from './NoteEditorLogic';
import BubbleNoteEditor from './BubbleNoteEditor';
import { useLayoutContext } from '../../../contexts/LayoutContext';
import PromptSelector from '../../common/PromptSelector';
import AiModelPill from '../../common/AiModelPill';
import { AttachmentAiBadges, TranscriptToggle } from '../AttachmentAiInfo';
import { PRODUCT_TAGS, formatAutoSaveTime } from './NoteEditorTypes';
import { useTagOptions } from '../../../hooks/useTagOptions';
import { canonicalTag, groupTagOptions } from '../../../utils/editor/tagOptions';
import type { NoteEditorProps } from './NoteEditorTypes';
import type { MeetingType } from '../../../types';
import { describeDraftTime, parseServerTime } from '../../../utils/editor/noteDraft';
import { countOpenSuggestions, customerKey, entityMatchLabel, personKey, tagKey, tagSourceLabel } from '../../../utils/editor/metadataSuggestions';
import BxSelect from '../../common/BxSelect';

const formatServerTime = (value: string) => {
  const time = parseServerTime(value);
  return time === null ? value : describeDraftTime(time);
};

// Meeting-type taxonomy. Each maps to its meeting-* color token and
// keeps >=4.5:1 text contrast via the *-dark text on *-light background.
//   internal = Internal, customer = Customer (remote),
//   onsite = On-site Customer (captures LOCATION), partner = Partner,
//   generic = Generic (no interaction).
const MEETING_TYPES: ReadonlyArray<{
  value: MeetingType;
  label: string;
  Icon: typeof FileText;
  activeClass: string;
}> = [
  {
    value: 'internal',
    label: 'Internal',
    Icon: FileText,
    activeClass: 'bg-meeting-internal-light text-meeting-internal-dark border-2 border-meeting-internal',
  },
  {
    value: 'customer',
    label: 'Customer',
    Icon: Building2,
    activeClass: 'bg-meeting-customer-light text-meeting-customer-dark border-2 border-meeting-customer',
  },
  {
    value: 'onsite',
    label: 'On-site Customer',
    Icon: MapPin,
    activeClass: 'bg-meeting-onsite-light text-meeting-onsite-dark border-2 border-meeting-onsite',
  },
  {
    value: 'email',
    label: 'E-Mail',
    Icon: Mail,
    activeClass: 'bg-meeting-email-light text-meeting-email-dark border-2 border-meeting-email',
  },
  {
    value: 'partner',
    label: 'Partner',
    Icon: Handshake,
    activeClass: 'bg-meeting-partner-light text-meeting-partner-dark border-2 border-meeting-partner',
  },
  {
    value: 'generic',
    label: 'Generic',
    Icon: StickyNote,
    activeClass: 'bg-meeting-generic-light text-meeting-generic-dark border-2 border-meeting-generic',
  },
];

function NoteEditor(props: NoteEditorProps) {
  const logic = useNoteEditorLogic(props);
  const { options: tagOptions } = useTagOptions(PRODUCT_TAGS);
  const [tagMore, setTagMore] = useState(false);
  const tagGroups = groupTagOptions(tagOptions, logic.selectedTags, logic.tagInput);
  // The Bubble layout draws its own editor (BubbleNoteEditor.tsx); the Insights layout keeps the one below.
  const bubble = useLayoutContext().layout === 'bubble';
  // Quick-add popups: Esc and backdrop ask before throwing away typed input (#156).
  const personClose = useDialogClose({
    dirty: logic.newPerson.name.trim() !== '',
    onClose: () => logic.setShowNewPerson(false),
    active: logic.showNewPerson,
  });
  const customerClose = useDialogClose({
    dirty: Object.values(logic.newCustomer).some((v) => String(v).trim() !== ''),
    onClose: () => logic.setShowNewCustomer(false),
    active: logic.showNewCustomer,
  });
  const { note } = props;
  const [showDrawingCanvas, setShowDrawingCanvas] = useState(false);

  // Stable key for the LexicalEditor so it does NOT remount when a brand-new
  // note auto-saves (autoSavedNoteId resolving must not change the key).
  // The key only changes when the user truly opens a different existing note.
  // For a new-note session the key stays 'new-note' for the editor's lifetime.
  const editorKeyRef = useRef<string>(note?.id ? `note-${note.id}` : 'new-note');
  if (note?.id && editorKeyRef.current !== `note-${note.id}`) {
    editorKeyRef.current = `note-${note.id}`;
  }
  const editorKey = editorKeyRef.current;

  const handleDrawingSave = async (dataUrl: string) => {
    try {
      // Get the note ID (either existing note or auto-saved note)
      const noteId = note?.id ?? logic.autoSavedNoteId;
      
      if (!noteId) {
        alert('Please save the note first before adding drawings.');
        return;
      }

      // Upload the drawing as an image
      const imageResponse = await uploadImage(noteId, dataUrl);
      
      // Get the image URL
      const imageUrl = getImageUrl(imageResponse.id);
      
      // Insert the drawing as a markdown image with the proper URL
      const imageMarkdown = `\n\n![Drawing](${imageUrl})\n\n`;
      logic.setContent(logic.content + imageMarkdown);
      
      // Track the uploaded image
      logic.handleImageUpload(imageResponse.id);
      
      setShowDrawingCanvas(false);
    } catch (error) {
      console.error('Failed to upload drawing:', error);
      alert('Failed to save drawing. Please try again.');
    }
  };

  // ---- Attachments (files) in the editor ----
  // Works once the note has an id (existing note, or after the first save sets
  // autoSavedNoteId). Mirrors the Insights rail uploader.
  const attachNoteId = note?.id ?? logic.autoSavedNoteId;
  // latest note text for async callbacks (a recording can finish long after it started)
  const contentRef = useRef(logic.content);
  contentRef.current = logic.content;
  const attachInputRef = useRef<HTMLInputElement | null>(null);
  const [attachments, setAttachments] = useState<NoteImage[]>([]);
  const [attachBusy, setAttachBusy] = useState(false);
  // Pending delete confirmation: { id, name } or null
  const [pendingAttachDelete, setPendingAttachDelete] = useState<{ id: string; name: string } | null>(null);
  // In-app attachment preview (pdf / text / markdown); images go through lightbox
  const [editorPreview, setEditorPreview] = useState<{ file: NoteImage; mode: 'pdf' | 'text' | 'markdown'; text: string; loading: boolean } | null>(null);
  // Full-screen image lightbox
  const [editorLightbox, setEditorLightbox] = useState<{ src: string; alt: string } | null>(null);

  // Close editor lightbox or file preview on Escape (above the editor on the Esc stack)
  useEscapeClose(() => { setEditorLightbox(null); setEditorPreview(null); }, !!editorLightbox || !!editorPreview);

  useEffect(() => {
    if (!editorLightbox && !editorPreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { setEditorLightbox(null); setEditorPreview(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editorLightbox, editorPreview]);

  useEffect(() => {
    if (!attachNoteId) { setAttachments([]); return; }
    let active = true;
    getNoteImages(attachNoteId).then(d => { if (active) setAttachments(d); }).catch(() => {});
    return () => { active = false; };
  }, [attachNoteId]);

  const reloadAttachments = async () => {
    if (!attachNoteId) return;
    try { setAttachments(await getNoteImages(attachNoteId)); } catch { /* ignore */ }
  };

  // Auto-vectorize text-heavy formats that benefit from embedding.
  const shouldAutoVectorize = (file: File): boolean => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    return ['md', 'html', 'htm', 'txt', 'csv', 'vtt', 'srt', 'json'].includes(ext);
  };

  const handleAttachUpload = async (file: File) => {
    if (!attachNoteId || attachBusy) return;
    setAttachBusy(true);
    try {
      await uploadFile(file, attachNoteId, shouldAutoVectorize(file));
      await reloadAttachments();
      notifyAttachmentsChanged();
    } catch (err) {
      console.error('File upload failed', err);
      alert(`Upload failed: ${file.name}. Check the file type is allowed.`);
    } finally {
      setAttachBusy(false);
    }
  };

  // Let the Insights rail (a separate component) refresh its attachments list
  // immediately when the editor changes attachments — no manual refresh needed.
  const notifyAttachmentsChanged = () => {
    if (attachNoteId) {
      window.dispatchEvent(new CustomEvent('note-attachments-changed', { detail: { noteId: attachNoteId } }));
    }
  };

  const onAttachPicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) void handleAttachUpload(file);
  };

  const handleAttachDelete = (id: string, name: string) => {
    setPendingAttachDelete({ id, name });
  };

  const confirmAttachDelete = async () => {
    if (!pendingAttachDelete) return;
    const { id } = pendingAttachDelete;
    setPendingAttachDelete(null);
    setAttachments(prev => prev.filter(a => a.id !== id)); // optimistic
    try { await deleteImage(id); notifyAttachmentsChanged(); }
    catch (err) { console.error('Delete attachment failed', err); await reloadAttachments(); }
  };

  const openEditorPreview = (file: NoteImage) => {
    const name = (file.original_filename || file.filename || '').toLowerCase();
    const mime = (file.mime_type || '').toLowerCase();
    // HTML → new browser tab (rendered natively)
    if (name.endsWith('.html') || name.endsWith('.htm') || mime.includes('text/html')) {
      window.open(getImageUrl(file.id), '_blank', 'noopener,noreferrer');
      return;
    }
    // Image → full-screen lightbox
    if ((file.kind ?? 'image') === 'image' && mime.startsWith('image/')) {
      setEditorLightbox({ src: getImageUrl(file.id), alt: file.original_filename || file.filename });
      return;
    }
    // PDF → embedded iframe
    if (mime.includes('pdf') || name.endsWith('.pdf')) {
      setEditorPreview({ file, mode: 'pdf', text: '', loading: false });
      return;
    }
    // Markdown → rendered ReactMarkdown
    if (name.endsWith('.md') || mime === 'text/markdown') {
      setEditorPreview({ file, mode: 'markdown', text: '', loading: true });
      getFileText(file.id)
        .then(r => setEditorPreview(p => (p && p.file.id === file.id ? { ...p, text: r.text || '', loading: false } : p)))
        .catch(() => setEditorPreview(p => (p && p.file.id === file.id ? { ...p, text: 'Could not load a preview for this file.', loading: false } : p)));
      return;
    }
    // Everything else → plain text
    setEditorPreview({ file, mode: 'text', text: '', loading: true });
    getFileText(file.id)
      .then(r => setEditorPreview(p => (p && p.file.id === file.id ? { ...p, text: r.text || '(no readable text in this file)', loading: false } : p)))
      .catch(() => setEditorPreview(p => (p && p.file.id === file.id ? { ...p, text: 'Could not load a preview for this file.', loading: false } : p)));
  };

  const handleAttachTranscript = async (id: string, transcript: boolean) => {
    try {
      const updated = await setImageTranscript(id, transcript);
      setAttachments(prev => prev.map(a => (a.id === id ? { ...a, ...updated } : a)));
    } catch (err) {
      console.error('Transcript toggle failed', err);
    }
  };

  const handleAttachVectorize = async (id: string, vectorize: boolean) => {
    setAttachments(prev => prev.map(a => (a.id === id ? { ...a, vectorize } : a))); // optimistic
    try {
      const updated = await setImageVectorize(id, vectorize);
      setAttachments(prev => prev.map(a => (a.id === id ? updated : a)));
      notifyAttachmentsChanged();
    } catch (err) {
      console.error('Vectorize toggle failed', err);
      setAttachments(prev => prev.map(a => (a.id === id ? { ...a, vectorize: !vectorize } : a))); // revert
    }
  };

  return (
    <>
      {bubble ? (
        <BubbleNoteEditor
          logic={logic}
          props={props}
          editorKey={editorKey}
          attach={{
            noteId: attachNoteId ?? null,
            items: attachments,
            busy: attachBusy,
            inputRef: attachInputRef,
            accept: EDITOR_FILE_ACCEPT,
            onPicked: onAttachPicked,
            onDelete: handleAttachDelete,
            onPreview: openEditorPreview,
            onTranscript: handleAttachTranscript,
            onVectorize: handleAttachVectorize,
          }}
          onDraw={() => setShowDrawingCanvas(true)}
          onVoiceDone={() => { void reloadAttachments(); notifyAttachmentsChanged(); }}
          onVoiceText={(text) => { const cur = contentRef.current; logic.setContent(cur.trim() ? `${cur.replace(/\s+$/, '')}\n\n${text}` : text); }}
        />
      ) : (
      <div className="modal-backdrop" onClick={logic.handleCloseRequest}>
        <div className="modal-content" onClick={(e) => e.stopPropagation()}>
          <div className="flex justify-end items-center mb-4">
            <button
              onClick={logic.handleCloseRequest}
              className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
              title="Close"
            >
              <X className="w-4 h-4 text-apple-gray-600" />
            </button>
          </div>

          {logic.draftBanner && (
            <div
              role="alert"
              data-testid="draft-banner"
              className="mb-4 rounded-lg border border-warning bg-warning-light px-3 py-2.5 text-sm text-warning-dark"
            >
              <p className="font-semibold">
                {logic.draftBanner.kind === 'conflict'
                  ? 'An unsaved draft from before a newer save was found'
                  : 'Unsaved changes were found for this note'}
              </p>
              <p className="mt-0.5 text-xs">
                Draft kept in this browser, {describeDraftTime(logic.draftBanner.savedAt)}.
                {logic.draftBanner.kind === 'conflict' && logic.draftBanner.serverUpdatedAt && (
                  <> The note was saved again afterwards ({formatServerTime(logic.draftBanner.serverUpdatedAt)}). Restoring the draft and saving would replace that newer version.</>
                )}
              </p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={logic.restoreDraft} className="btn btn-primary !py-1 !px-3 text-xs">
                  Restore draft
                </button>
                <button type="button" onClick={logic.discardDraft} className="btn btn-secondary !py-1 !px-3 text-xs">
                  {logic.draftBanner.kind === 'conflict' ? 'Keep the saved version' : 'Discard draft'}
                </button>
              </div>
            </div>
          )}

          <div className="ne-body space-y-4">
            <div className="ne-main space-y-4">
            {/* Title Input */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="note-title" className="block text-xs font-medium text-apple-gray-700">
                  Title <span className="text-error" aria-hidden="true">*</span>
                  <span className="sr-only">(required)</span>
                </label>
                <AiModelPill feature="title" />
              </div>
              <div className="relative">
                <input
                  id="note-title"
                  type="text"
                  value={logic.title}
                  onChange={(e) => logic.setTitle(e.target.value)}
                  onBlur={logic.validateTitle}
                  aria-required="true"
                  aria-invalid={logic.titleError ? true : undefined}
                  aria-describedby={logic.titleError ? 'note-title-error' : undefined}
                  className={`input text-sm py-1.5 pr-24 ${
                    logic.titleError ? 'border-error focus:ring-error' : ''
                  }`}
                  placeholder="Note title"
                  required
                />
                <span className="absolute right-[84px] top-1/2 -translate-y-1/2">
                  <PromptSelector application="title" variant="icon" className="!p-1.5 !bg-transparent" />
                </span>
                <button
                  type="button"
                  onClick={logic.handleGenerateTitle}
                  disabled={!logic.content.trim() || logic.isGeneratingTitle}
                  className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center gap-1 px-2 py-1 text-xs font-medium text-primary hover:text-primary-hover hover:bg-info-light rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Generate title from content using AI"
                >
                  <Sparkles className="w-3 h-3" />
                  {logic.isGeneratingTitle ? 'Gen...' : 'Generate'}
                </button>
              </div>
              {logic.titleError && (
                <p
                  id="note-title-error"
                  role="alert"
                  className="mt-1 flex items-center gap-1 text-xs text-error"
                >
                  <AlertCircle className="w-3 h-3 flex-shrink-0" />
                  {logic.titleError}
                </p>
              )}
            </div>

            {/* Voice note: at the top so it is easy to find; works for new notes too (text is added to the note) */}
            <VoiceRecorder
              noteId={attachNoteId ?? null}
              accountId={props.accountId}
              autoStart={!!props.startRecording && !props.note}
              onTranscribed={() => { void reloadAttachments(); notifyAttachmentsChanged(); }}
              onInsertText={(text) => { const cur = contentRef.current; logic.setContent(cur.trim() ? `${cur.replace(/\s+$/, '')}\n\n${text}` : text); }}
            />

            {/* Toolbar */}
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={logic.handleRewrite}
                  disabled={logic.isRewriting || !logic.content.trim()}
                  className={`px-2 py-1 text-xs font-semibold rounded-md border transition-colors flex items-center gap-1 ${
                    logic.isRewriting || !logic.content.trim()
                      ? 'border-apple-gray-200 text-apple-gray-400 cursor-not-allowed'
                      : 'border-apple-blue-200 text-apple-blue-700 hover:bg-apple-blue-50'
                  }`}
                  title="AI Rewrite - Improve formatting and clarity while preserving all information"
                >
                  <Sparkles className={`w-3 h-3 ${logic.isRewriting ? 'animate-pulse' : ''}`} />
                  {logic.isRewriting ? 'Rewriting...' : 'AI Rewrite'}
                </button>
                <PromptSelector application="rewrite" variant="icon" className="!p-1.5" />
                <AiModelPill feature="rewrite" />
                <BxSelect
                  value={logic.targetLanguage}
                  onChange={(e) => logic.setTargetLanguage(e.target.value as 'auto' | 'de' | 'en')}
                  className="px-2 py-1 text-xs font-medium rounded-md border border-apple-gray-300 bg-surface text-apple-gray-700 hover:bg-apple-gray-50 focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                  title="Select output language for rewrite"
                >
                  <option value="auto">Auto (same as input)</option>
                  <option value="de">German</option>
                  <option value="en">English</option>
                </BxSelect>
                {logic.rewriteModelUsed && (
                  <span
                    className="px-2 py-1 text-xs rounded-md border border-success bg-success-light text-success-dark"
                    title="Model used for rewrite"
                  >
                    {logic.rewriteModelUsed}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => logic.setAutoSaveEnabled(!logic.autoSaveEnabled)}
                  className={`px-2 py-1 text-xs font-semibold rounded-md border transition-colors flex items-center gap-1.5 ${
                    logic.autoSaveEnabled
                      ? 'border-success bg-success-light text-success-dark hover:bg-success-light'
                      : 'border-apple-gray-200 bg-apple-gray-50 text-apple-gray-600 hover:bg-apple-gray-100'
                  }`}
                  title={logic.autoSaveEnabled ? 'Auto-save enabled (click to disable)' : 'Auto-save disabled (click to enable)'}
                >
                  <div className={`relative inline-flex h-3 w-5 items-center rounded-full transition-colors ${
                    logic.autoSaveEnabled ? 'bg-success-light0' : 'bg-apple-gray-400'
                  }`}>
                    <span
                      className={`inline-block h-2 w-2 transform rounded-full bg-white transition-transform ${
                        logic.autoSaveEnabled ? 'translate-x-2.5' : 'translate-x-0.5'
                      }`}
                    />
                  </div>
                  <span>Auto-save</span>
                </button>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs text-apple-gray-500" aria-live="polite">
                  {logic.saveStatus === 'success' ? (
                    <span className="flex items-center gap-1 text-success-dark">
                      <Check className="w-3 h-3" /> Saved
                    </span>
                  ) : logic.saveStatus === 'error' ? (
                    <span className="flex items-center gap-1 text-error">
                      <AlertCircle className="w-3 h-3" /> Save failed
                    </span>
                  ) : (
                    logic.lastAutoSavedAt && `${logic.autoSaveEnabled ? 'Saved' : 'Last saved'} ${formatAutoSaveTime(logic.lastAutoSavedAt)}`
                  )}
                </span>
                {note?.id && (
                  <button
                    type="button"
                    onClick={logic.handleRegenerateEmbedding}
                    disabled={logic.isEmbedding}
                    className={`p-1 rounded-md transition ${
                      note.embedding_ready 
                        ? 'text-success hover:bg-success-light' 
                        : 'text-apple-gray-400 hover:bg-apple-gray-100'
                    } ${logic.isEmbedding ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                    title={logic.isEmbedding ? 'Regenerating embedding...' : 'Regenerate embedding'}
                    aria-label="Regenerate embedding"
                  >
                    <RefreshCw className={`w-3 h-3 ${logic.isEmbedding ? 'animate-spin' : ''}`} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={logic.handleSaveWithoutClose}
                  className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium bg-black text-white rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  disabled={logic.loading || !logic.title.trim()}
                  aria-busy={logic.loading}
                >
                  {logic.loading && <RefreshCw className="w-3 h-3 animate-spin" />}
                  {logic.loading ? 'Saving...' : 'Save'}
                </button>
              </div>
            </div>

            {/* Content Editor */}
            <div>
              {logic.rewriteUndo && !logic.showRewritePreview && (
                <div className="mb-2 flex items-center justify-between gap-2 p-2 bg-apple-blue-50 border border-apple-blue-200 rounded-lg" role="status">
                  <span className="text-xs font-medium text-apple-blue-900">AI rewrite applied. Not saved yet.</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={logic.handleUndoRewrite}
                      className="px-2 py-1 text-xs font-medium bg-apple-blue-600 text-white rounded-md hover:bg-apple-blue-700 transition-colors"
                      title="Put the text back as it was before the rewrite"
                    >
                      Undo rewrite
                    </button>
                    <button
                      type="button"
                      onClick={logic.dismissRewriteUndo}
                      className="px-2 py-1 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 transition-colors"
                    >
                      Keep
                    </button>
                  </div>
                </div>
              )}
              {logic.showRewritePreview && logic.rewrittenContent ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between p-2 bg-apple-blue-50 border border-apple-blue-200 rounded-lg">
                    <div className="flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-apple-blue-700" />
                      <span className="text-xs font-medium text-apple-blue-900">AI Rewritten Version</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-apple-blue-900" aria-label="Summary of changes">
                        {(() => {
                          const summary = summarizeDiff(diffLines(logic.content, logic.editableRewrittenContent));
                          return summary.changed ? `+${summary.added} / -${summary.removed} lines` : 'no changes';
                        })()}
                      </span>
                      <div className="inline-flex rounded-md border border-apple-blue-200 overflow-hidden" role="group" aria-label="Compare view">
                        {(['changes', 'side'] as const).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            aria-pressed={logic.rewriteViewMode === mode}
                            onClick={() => logic.setRewriteViewMode(mode)}
                            className={`px-2 py-1 text-xs font-medium transition-colors ${
                              logic.rewriteViewMode === mode ? 'bg-apple-blue-600 text-white' : 'bg-white text-apple-blue-700 hover:bg-apple-blue-50'
                            }`}
                          >
                            {mode === 'changes' ? 'Changes' : 'Side by side'}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={logic.handleApplyRewrite}
                        className="px-2 py-1 text-xs font-medium bg-apple-blue-600 text-white rounded-md hover:bg-apple-blue-700 transition-colors flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        Apply
                      </button>
                      <button
                        type="button"
                        onClick={logic.handleCancelRewrite}
                        className="px-2 py-1 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 transition-colors flex items-center gap-1"
                      >
                        <XIcon className="w-3 h-3" />
                        Cancel
                      </button>
                    </div>
                  </div>
                  {logic.rewriteViewMode === 'changes' ? (
                    <RewriteDiffView before={logic.content} after={logic.editableRewrittenContent} />
                  ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="text-xs font-semibold text-apple-gray-500 uppercase mb-1">Original</div>
                      <div className="input min-h-[400px] max-h-[60vh] overflow-y-auto text-sm text-apple-gray-600 bg-apple-gray-50">
                        {logic.content || '*No content yet*'}
                      </div>
                    </div>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <div className="text-xs font-semibold text-apple-gray-500 uppercase">
                          AI Rewritten
                        </div>
                        <button
                          type="button"
                          onClick={() => logic.setShowRewriteRenderedPreview(!logic.showRewriteRenderedPreview)}
                          className="px-2 py-0.5 text-xs rounded border border-apple-gray-300 text-apple-gray-600 hover:bg-apple-gray-100"
                        >
                          {logic.showRewriteRenderedPreview ? 'Edit' : 'Preview'}
                        </button>
                      </div>
                      {logic.showRewriteRenderedPreview ? (
                        <div className="input min-h-[400px] max-h-[60vh] overflow-y-auto text-sm bg-surface">
                          <ReactMarkdown
                            components={{
                              h1: ({ children }) => <h1 className="text-xl font-bold mb-2 mt-4 first:mt-0">{children}</h1>,
                              h2: ({ children }) => <h2 className="text-lg font-bold mb-2 mt-3 first:mt-0">{children}</h2>,
                              h3: ({ children }) => <h3 className="text-base font-bold mb-1.5 mt-2 first:mt-0">{children}</h3>,
                              h4: ({ children }) => <h4 className="text-sm font-bold mb-1 mt-2 first:mt-0">{children}</h4>,
                              p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                              strong: ({ children }) => <strong className="font-bold">{children}</strong>,
                              ul: ({ children }) => <ul className="list-disc ml-4 mb-2">{children}</ul>,
                              ol: ({ children }) => <ol className="list-decimal ml-4 mb-2">{children}</ol>,
                              li: ({ children }) => <li className="mb-0.5">{children}</li>,
                              code: ({ children, ...props }) => {
                                const inline = !props.className?.includes('language-');
                                if (inline) {
                                  return <code className="bg-gray-100 px-1.5 py-0.5 rounded text-sm font-mono text-gray-800">{children}</code>;
                                }
                                const content = typeof children === 'string' ? children : 
                                              Array.isArray(children) ? children.join('') : String(children);
                                const trimmedContent = content.split('\n').map(line => line.trimStart()).join('\n');
                                return <code className="block bg-gray-100 p-2 rounded text-sm font-mono text-gray-800 overflow-x-auto whitespace-pre">{trimmedContent}</code>;
                              },
                              pre: ({ children }) => <pre className="mb-2 overflow-x-auto">{children}</pre>,
                            }}
                          >
                            {logic.editableRewrittenContent}
                          </ReactMarkdown>
                        </div>
                      ) : (
                        <SmartTextarea
                          autoGrow={false}
                          value={logic.editableRewrittenContent}
                          onChange={(e) => logic.setEditableRewrittenContent(e.target.value)}
                          className="input text-sm min-h-[400px] max-h-[60vh] resize-y overflow-y-auto"
                          placeholder="AI rewritten content (you can edit this before applying)..."
                        />
                      )}
                    </div>
                  </div>
                  )}
                </div>
              ) : (
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <button
                      type="button"
                      onClick={() => logic.setShowPreview(!logic.showPreview)}
                      className="min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 flex items-center gap-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
                      title={logic.showPreview ? 'Switch to edit mode' : 'Preview markdown'}
                      aria-label={logic.showPreview ? 'Switch to edit mode' : 'Preview markdown'}
                      aria-pressed={logic.showPreview}
                    >
                      {logic.showPreview ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                      {logic.showPreview ? 'Edit' : 'Preview'}
                    </button>
                    <button
                      type="button"
                      onClick={() => logic.setShowRawText(!logic.showRawText)}
                      className={`min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-md border flex items-center gap-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500 ${
                        logic.showRawText
                          ? 'border-techsales bg-techsales-light text-techsales-dark hover:bg-techsales-light'
                          : 'border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100'
                      }`}
                      title="Toggle raw text view - See markdown formatting (**, ```, etc.)"
                      aria-label="Toggle raw markdown view"
                      aria-pressed={logic.showRawText}
                    >
                      <FileText className="w-3 h-3" />
                      {logic.showRawText ? 'Rendered' : 'Raw'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDrawingCanvas(true)}
                      className="min-h-[32px] px-2.5 py-1 text-xs font-semibold rounded-md border border-apple-gray-200 text-apple-gray-700 hover:bg-apple-gray-100 flex items-center gap-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500"
                      title="Open drawing canvas to create sketches"
                      aria-label="Open drawing canvas"
                    >
                      <Pencil className="w-3 h-3" />
                      Draw
                    </button>
                  </div>
                  {logic.showRawText ? (
                    <div className="mb-4 min-h-[400px]">
                      <SmartTextarea
                        value={logic.content}
                        onChange={(e) => logic.setContent(e.target.value)}
                        onSave={() => {
                          if (!logic.loading && logic.title.trim()) void logic.handleSaveWithoutClose();
                        }}
                        className="bg-gray-50 border border-gray-300 rounded-md overflow-x-auto p-4 font-mono text-xs text-gray-800 whitespace-pre-wrap min-h-[400px] max-h-[60vh] overflow-y-auto w-full resize-y"
                        placeholder="*No content yet*"
                        spellCheck={false}
                      />
                    </div>
                  ) : logic.showPreview ? (
                    <div className="input text-sm min-h-[400px] max-h-[60vh] overflow-y-auto p-3 bg-surface note-preview">
                      <style>{`
                        .note-preview ul {
                          list-style-type: disc;
                        }
                        .note-preview ul ul {
                          list-style-type: '- ';
                        }
                      `}</style>
                      <ReactMarkdown
                        remarkPlugins={[remarkGfm]}
                        components={{
                          h1: ({ children }) => <h1 className="text-lg font-bold mb-2 mt-3 first:mt-0">{children}</h1>,
                          h2: ({ children }) => <h2 className="text-base font-bold mb-2 mt-3 first:mt-0">{children}</h2>,
                          h3: ({ children }) => <h3 className="text-sm font-bold mb-1.5 mt-2 first:mt-0">{children}</h3>,
                          h4: ({ children }) => <h4 className="text-sm font-semibold mb-1 mt-2 first:mt-0">{children}</h4>,
                          p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                          strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                          code: ({ children, className }) => {
                            const isBlock = className?.includes('language-');
                            if (isBlock) {
                              return (
                                <code
                                  className={`${className} font-mono text-gray-900`}
                                  style={{ fontSize: '12px', lineHeight: '1.6' }}
                                >
                                  {children}
                                </code>
                              );
                            }
                            return (
                              <code
                                className="bg-gray-100 px-1.5 py-0.5 rounded font-mono text-gray-800"
                                style={{ fontSize: '12px' }}
                              >
                                {children}
                              </code>
                            );
                          },
                          pre: ({ children }) => (
                            <pre
                              className="bg-gray-100 border border-gray-300 rounded-md overflow-x-auto mb-3 p-3 font-mono"
                              style={{ fontSize: '12px', lineHeight: '1.6', backgroundColor: '#f3f4f6' }}
                            >
                              {children}
                            </pre>
                          ),
                          ul: ({ children }) => <ul className="mb-2 space-y-0.5 ml-5 pl-0">{children}</ul>,
                          ol: ({ children }) => <ol className="list-decimal mb-2 space-y-0.5 ml-5 pl-0">{children}</ol>,
                          li: ({ children }) => <li className="mb-0.5 ml-0">{children}</li>,
                          table: ({ children }) => (
                            <div className="overflow-x-auto my-3">
                              <table className="min-w-full border-collapse border border-apple-gray-300 text-sm">
                                {children}
                              </table>
                            </div>
                          ),
                          thead: ({ children }) => <thead className="bg-apple-gray-100">{children}</thead>,
                          tbody: ({ children }) => <tbody>{children}</tbody>,
                          tr: ({ children }) => <tr className="border-b border-apple-gray-200">{children}</tr>,
                          th: ({ children }) => (
                            <th className="border border-apple-gray-300 px-3 py-2 text-left font-semibold text-apple-gray-700">
                              {children}
                            </th>
                          ),
                          td: ({ children }) => (
                            <td className="border border-apple-gray-300 px-3 py-2 text-apple-gray-600">
                              {children}
                            </td>
                          ),
                        }}
                      >
                        {logic.content || '*No content yet*'}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    <LexicalEditor
                      key={editorKey}
                      value={logic.content}
                      onChange={logic.setContent}
                      placeholder="Note content... (supports **bold**, `code`, ```code blocks```)"
                      className="flex flex-col"
                      noteId={note?.id ?? logic.autoSavedNoteId}
                      onImageUpload={logic.handleImageUpload}
                      onSave={() => {
                        if (!logic.loading && logic.title.trim()) void logic.handleSaveWithoutClose();
                      }}
                    />
                  )}
                </div>
              )}
            </div>

            </div>
            <div className="ne-side space-y-4">
            {/* Date and Meeting Type */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-apple-gray-700 mb-1">
                  Date
                </label>
                <input
                  type="date"
                  value={logic.dueDate}
                  onChange={(e) => logic.setDueDate(e.target.value)}
                  className="input text-xs py-1 max-w-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-apple-gray-700 mb-2">
                  Meeting Type
                </label>
                <div
                  role="radiogroup"
                  aria-label="Meeting type"
                  className="flex gap-2 flex-wrap"
                >
                  {MEETING_TYPES.map(({ value, label, Icon, activeClass }) => {
                    const active = logic.meetingType === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={label}
                        onClick={() => logic.setMeetingType(value)}
                        className={`flex items-center gap-2 min-h-[36px] px-3 py-2 rounded-lg text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-apple-blue-500 ${
                          active
                            ? activeClass
                            : 'bg-apple-gray-50 text-apple-gray-600 border-2 border-apple-gray-200 hover:bg-apple-gray-100'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
                {/* Location is captured/shown ONLY for On-site Customer. */}
                {logic.meetingType === 'onsite' && (
                  <div className="space-y-2 mt-2">
                    <label className="flex items-center gap-1 text-xs font-medium text-apple-gray-600">
                      <MapPin className="w-3 h-3" />
                      Location
                    </label>
                    <input
                      type="text"
                      value={logic.locationCity}
                      onChange={(e) => logic.setLocationCity(e.target.value)}
                      className="input text-xs py-1 max-w-xs"
                      placeholder="City"
                      aria-label="City"
                    />
                    <input
                      type="text"
                      value={logic.locationAddress}
                      onChange={(e) => logic.setLocationAddress(e.target.value)}
                      className="input text-xs py-1 max-w-xs"
                      placeholder="Address"
                      aria-label="Address"
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Persons and Tags */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-medium text-apple-gray-700">
                    Assign Persons
                  </label>
                  <button
                    type="button"
                    onClick={() => logic.setShowNewPerson(true)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                  >
                    <Plus className="w-3 h-3" /> New
                  </button>
                </div>
                <div className="border border-apple-gray-200 rounded-lg max-h-48 overflow-y-auto">
                  {logic.filteredPersons.length === 0 && (
                    <div className="p-2 text-xs text-apple-gray-500">No persons available</div>
                  )}
                  {logic.filteredPersons.map((person) => {
                    const selected = logic.selectedPersons.includes(person.id);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => logic.togglePerson(person.id)}
                        className={`w-full text-left px-2 py-1.5 border-b border-apple-gray-100 last:border-b-0 transition-colors ${
                          selected ? 'bg-apple-blue-50' : 'hover:bg-apple-gray-50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-medium text-apple-gray-900 leading-tight break-words">
                              {person.name}
                            </div>
                            <div className="flex flex-wrap items-center gap-1 text-[10px] text-apple-gray-500">
                              {person.role_type && <span>{person.role_type}</span>}
                            </div>
                          </div>
                          <span
                            className={`text-xs px-1.5 py-0.5 rounded-full ${
                              selected
                                ? 'bg-apple-blue-500 text-white'
                                : 'bg-apple-gray-100 text-apple-gray-600'
                            }`}
                          >
                            {selected ? 'Selected' : 'Select'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-apple-gray-700 mb-1">
                  Tags (products and topics)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {logic.selectedTags.map((tag) => (
                    <button
                      key={`selected-${tag}`}
                      type="button"
                      onClick={() => logic.toggleTag(tag)}
                      className="px-2 py-0.5 rounded-full text-xs bg-black text-white hover:bg-gray-800 transition-colors"
                      title="Remove tag"
                    >
                      {tag}
                    </button>
                  ))}
                  <input
                    type="text"
                    value={logic.tagInput}
                    onChange={(e) => logic.setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const tag = canonicalTag(logic.tagInput, tagOptions);
                        if (tag && !logic.selectedTags.some((t) => t.toLowerCase() === tag.toLowerCase())) logic.toggleTag(tag);
                        logic.setTagInput('');
                      }
                    }}
                    className="px-2 py-0.5 text-xs border border-apple-gray-300 rounded-md focus:outline-none focus:ring-1 focus:ring-apple-blue-500 focus:border-apple-blue-500 min-w-[80px] max-w-[120px]"
                    placeholder="Add tag..."
                    aria-label="Add tag"
                  />
                  {[...tagGroups.top, ...(tagMore ? tagGroups.more : [])].map(({ tag, count }) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => { logic.toggleTag(tag); logic.setTagInput(''); }}
                      className="px-2 py-0.5 rounded-md text-xs transition-colors bg-apple-blue-50 text-apple-blue-700 hover:bg-apple-blue-100"
                      title={count > 0 ? `Used on ${count} ${count === 1 ? 'note' : 'notes'}` : 'Example tag'}
                    >
                      {tag}
                    </button>
                  ))}
                  {tagGroups.more.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setTagMore((v) => !v)}
                      aria-expanded={tagMore}
                      className="px-2 py-0.5 rounded-md text-xs font-medium text-apple-blue-700 hover:bg-apple-blue-50"
                    >
                      {tagMore ? 'Fewer tags' : `+${tagGroups.more.length} more`}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Suggestions (BL-018): read-only hints, the user accepts each one */}
            <div className="rounded-lg border border-apple-gray-200 bg-apple-gray-50/60 p-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-apple-gray-700">Suggestions</span>
                <button
                  type="button"
                  onClick={logic.handleSuggestMetadata}
                  disabled={logic.suggestionsBusy || !(logic.title.trim() || logic.content.trim())}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors disabled:opacity-50"
                  title="Look for products, tags, people and customer contacts mentioned in the text. Nothing changes until you accept a suggestion."
                >
                  <Sparkles className="w-3 h-3" /> {logic.suggestionsBusy ? 'Looking...' : 'Suggest tags and links'}
                </button>
              </div>
              {logic.suggestionsError && <div className="mt-1 text-[11px] text-red-600">{logic.suggestionsError}</div>}
              {logic.suggestions && countOpenSuggestions(logic.openMetadataSuggestions) === 0 && (
                <div className="mt-1 text-[11px] text-apple-gray-500">Nothing new found in the text.</div>
              )}
              {logic.suggestions && countOpenSuggestions(logic.openMetadataSuggestions) > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {logic.openMetadataSuggestions.tags.map((s) => (
                    <span key={`st-${s.tag}`} className="inline-flex items-center rounded-full border border-apple-blue-200 bg-white text-[11px]" title={tagSourceLabel(s.source)}>
                      <button type="button" onClick={() => logic.acceptTagSuggestion(s.tag)} className="pl-2 pr-1 py-0.5 text-apple-blue-700 hover:text-apple-blue-900">
                        + {s.tag}
                      </button>
                      <button type="button" aria-label={`Dismiss ${s.tag}`} onClick={() => logic.dismissSuggestion(tagKey(s.tag))} className="pr-1.5 text-apple-gray-400 hover:text-apple-gray-700">
                        <XIcon className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {logic.openMetadataSuggestions.people.map((s) => (
                    <span key={`sp-${s.id}`} className="inline-flex items-center rounded-full border border-emerald-200 bg-white text-[11px]" title={`Person: ${entityMatchLabel(s.match)}`}>
                      <button type="button" onClick={() => logic.acceptPersonSuggestion(s.id)} className="pl-2 pr-1 py-0.5 text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1">
                        <Users className="w-3 h-3" /> + {s.name}
                      </button>
                      <button type="button" aria-label={`Dismiss ${s.name}`} onClick={() => logic.dismissSuggestion(personKey(s.id))} className="pr-1.5 text-apple-gray-400 hover:text-apple-gray-700">
                        <XIcon className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {logic.openMetadataSuggestions.customers.map((s) => (
                    <span key={`sc-${s.id}`} className="inline-flex items-center rounded-full border border-amber-200 bg-white text-[11px]" title={`Customer contact: ${entityMatchLabel(s.match)}`}>
                      <button type="button" onClick={() => logic.acceptCustomerSuggestion(s.id)} className="pl-2 pr-1 py-0.5 text-amber-700 hover:text-amber-900 inline-flex items-center gap-1">
                        <Contact className="w-3 h-3" /> + {s.name}
                      </button>
                      <button type="button" aria-label={`Dismiss ${s.name}`} onClick={() => logic.dismissSuggestion(customerKey(s.id))} className="pr-1.5 text-apple-gray-400 hover:text-apple-gray-700">
                        <XIcon className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Customer Contacts */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-medium text-apple-gray-700">
                  Customer Contacts
                </label>
                <button
                  type="button"
                  onClick={() => logic.setShowNewCustomer(true)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-apple-blue-600 hover:text-apple-blue-700 rounded px-1.5 py-0.5 hover:bg-apple-blue-50 transition-colors"
                >
                  <Plus className="w-3 h-3" /> New
                </button>
              </div>
              <div className="border border-apple-gray-200 rounded-lg max-h-48 overflow-y-auto">
                {logic.filteredCustomers.length === 0 && (
                  <div className="p-2 text-xs text-apple-gray-500">No customer contacts available</div>
                )}
                {logic.filteredCustomers.map((customer) => {
                  const selected = logic.selectedCustomers.includes(customer.id);
                  return (
                    <button
                      key={customer.id}
                      type="button"
                      onClick={() => logic.toggleCustomer(customer.id)}
                      className={`w-full text-left px-2 py-1.5 border-b border-apple-gray-100 last:border-b-0 transition-colors ${
                        selected ? 'bg-apple-blue-50' : 'hover:bg-apple-gray-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-medium text-apple-gray-900 leading-tight break-words">
                            {customer.name}
                          </div>
                          {customer.title && (
                            <div className="text-[10px] text-apple-gray-500">{customer.title}</div>
                          )}
                        </div>
                        <span
                          className={`text-xs px-1.5 py-0.5 rounded-full ${
                            selected
                              ? 'bg-apple-blue-500 text-white'
                              : 'bg-apple-gray-100 text-apple-gray-600'
                          }`}
                        >
                          {selected ? 'Selected' : 'Select'}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Attachments */}
            <div>
              <label className="block text-xs font-medium text-apple-gray-700 mb-1 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5" /> Attachments
              </label>
              {attachNoteId ? (
                <>
                  <input
                    ref={attachInputRef}
                    type="file"
                    accept={EDITOR_FILE_ACCEPT}
                    className="hidden"
                    onChange={onAttachPicked}
                  />
                  <button
                    type="button"
                    onClick={() => attachInputRef.current?.click()}
                    disabled={attachBusy}
                    className="px-2 py-1 text-xs font-medium bg-black text-white rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 flex items-center gap-1.5"
                  >
                    {attachBusy ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Paperclip className="w-3 h-3" />}
                    {attachBusy ? 'Uploading…' : 'Attach file'}
                  </button>
                  <p className="text-[10px] text-apple-gray-400 mt-1">
                    PDF, Word, PowerPoint, Excel, text/CSV, and Teams transcripts (.vtt) — tick “Vectorize” to include a file’s text in AI search & summaries.
                  </p>
                  {attachments.filter(a => a.kind === 'file').length > 0 && (
                    <div className="mt-2 space-y-1.5">
                      {attachments.filter(a => a.kind === 'file').map((a) => (
                        <div key={a.id} className="flex items-center gap-2 p-2 rounded-md border border-apple-gray-200 bg-apple-gray-50">
                          <FileText className="w-4 h-4 text-apple-gray-400 flex-shrink-0" />
                          <button
                            type="button"
                            onClick={() => openEditorPreview(a)}
                            title={`Preview ${a.original_filename || a.filename}`}
                            className="flex-1 min-w-0 text-xs text-apple-gray-800 hover:text-apple-blue-700 hover:underline text-left [overflow-wrap:anywhere]"
                          >
                            {a.original_filename || a.filename}
                          </button>
                          <a
                            href={getDownloadUrl(a.id)}
                            className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] text-apple-blue-600 hover:text-apple-blue-800"
                          >
                            <Download className="w-3 h-3" /> Download
                          </a>
                          <AttachmentAiBadges file={a} className="flex-shrink-0" />
                          <TranscriptToggle file={a} onChange={(v) => handleAttachTranscript(a.id, v)} className="flex-shrink-0" />
                          <label className="flex-shrink-0 inline-flex items-center gap-1 text-[11px] text-apple-gray-600 cursor-pointer" title="Add file text to AI search/embeddings">
                            <input
                              type="checkbox"
                              checked={!!a.vectorize}
                              onChange={(e) => handleAttachVectorize(a.id, e.target.checked)}
                              className="rounded border-apple-gray-300"
                            />
                            Vectorize
                          </label>
                          <button
                            type="button"
                            onClick={() => handleAttachDelete(a.id, a.original_filename || a.filename)}
                            title="Delete attachment"
                            className="flex-shrink-0 w-5 h-5 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              ) : (
                <p className="text-[11px] text-apple-gray-400 italic">Save the note first to attach files.</p>
              )}
            </div>

            {/* Links/Opportunities */}
            <div>
              <label className="block text-xs font-medium text-apple-gray-700 mb-1">
                Links (Salesforce, Box, SharePoint, Mural, etc.)
              </label>
              <div className="flex flex-wrap gap-2 mb-2">
                <input
                  type="text"
                  value={logic.opportunityTitle}
                  onChange={(e) => logic.setOpportunityTitle(e.target.value)}
                  className="input text-xs py-1 max-w-xs"
                  placeholder="Link title"
                />
                <input
                  type="url"
                  value={logic.opportunityLink}
                  onChange={(e) => logic.setOpportunityLink(e.target.value)}
                  className="input text-xs py-1 max-w-xs"
                  placeholder="https://..."
                />
                <button
                  type="button"
                  onClick={logic.addOpportunity}
                  className="px-2 py-1 text-xs font-medium bg-black text-white rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                  disabled={!logic.opportunityTitle.trim() || !logic.opportunityLink.trim()}
                >
                  Add Link
                </button>
              </div>

              {logic.noteOpportunities.length > 0 && (
                <div className="space-y-1.5">
                  {logic.noteOpportunities.map((opportunity, index) => {
                    const linkInfo = getLinkIconInfo(opportunity.link);
                    return (
                      <div
                        key={`${opportunity.title}-${index}`}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <div className="flex items-center gap-1.5 flex-1 min-w-0">
                          <span className="flex-shrink-0 text-apple-gray-500">
                            {linkInfo.icon}
                          </span>
                          <input
                            type="text"
                            value={opportunity.title}
                            onChange={(e) => logic.updateOpportunity(index, 'title', e.target.value)}
                            className="input text-xs py-1 flex-1 min-w-0"
                            placeholder="Link title"
                          />
                        </div>
                        <input
                          type="url"
                          value={opportunity.link}
                          onChange={(e) => logic.updateOpportunity(index, 'link', e.target.value)}
                          className="input text-xs py-1 max-w-xs"
                          placeholder="https://..."
                        />
                        <button
                          type="button"
                          onClick={() => logic.removeOpportunity(index)}
                          className="px-1.5 py-0.5 text-xs text-error hover:text-error-dark hover:bg-error-light rounded"
                          title="Unassign from this note (link remains in account)"
                        >
                          Unassign
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {logic.availableOpportunities.length > 0 && (
                <div className="mt-3">
                  <div className="text-xs font-semibold text-apple-gray-500 uppercase mb-1">
                    Existing links
                  </div>
                  <div className="space-y-1.5">
                    {logic.availableOpportunities.map((opportunity) => {
                      const linkInfo = getLinkIconInfo(opportunity.link);
                      return (
                        <div
                          key={opportunity.link}
                          className="flex flex-wrap items-center gap-2 text-xs"
                        >
                          <span className="flex-shrink-0 text-apple-gray-500">
                            {linkInfo.icon}
                          </span>
                          <span className="flex-1">{opportunity.title}</span>
                          <button
                            type="button"
                            onClick={() => window.open(opportunity.link, '_blank')}
                            className="px-1.5 py-0.5 text-xs text-apple-blue-600 hover:text-apple-blue-700 hover:bg-apple-blue-50 rounded"
                          >
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => logic.assignExistingOpportunity(opportunity)}
                            className="px-1.5 py-0.5 text-xs font-medium bg-apple-gray-100 text-apple-gray-700 rounded hover:bg-apple-gray-200 transition-colors"
                          >
                            Assign
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
            </div>
          </div>

          {/* Footer Buttons */}
          <div className="flex justify-end gap-3 mt-6">
            <button 
              onClick={logic.handleCloseRequest} 
              className="px-2 py-1 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={logic.loading}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={logic.handleSave}
              className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium bg-black text-white rounded-md hover:bg-gray-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              disabled={logic.loading || !logic.title.trim()}
              aria-busy={logic.loading}
            >
              {logic.loading && <RefreshCw className="w-3 h-3 animate-spin" />}
              {logic.loading ? 'Saving...' : 'Save & Close'}
            </button>
          </div>
        </div>
      </div>
      )}

      {/* Modals */}
      {logic.showNewPerson && (
        <div
          className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => { if (!logic.newPersonBusy) personClose.requestClose(); }}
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
                onClick={() => { if (!logic.newPersonBusy) personClose.requestClose(); }}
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
                  value={logic.newPerson.name}
                  onChange={e => logic.setNewPerson(v => ({ ...v, name: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') logic.handleCreatePerson(); }}
                  autoFocus
                  placeholder="Full name"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Role</span>
                <BxSelect
                  value={logic.newPerson.roleId}
                  onChange={e => logic.setNewPerson(v => ({ ...v, roleId: e.target.value }))}
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                >
                  <option value="">No role</option>
                  {logic.roles.map(role => (
                    <option key={role.id} value={role.id}>{role.name}</option>
                  ))}
                </BxSelect>
              </label>
              <p className="text-[11px] text-apple-gray-500">
                The new team member will be assigned to this account and selected on the note.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
              <button
                onClick={() => { if (!logic.newPersonBusy) logic.setShowNewPerson(false); }}
                className="text-[13px] font-medium rounded-lg px-3.5 py-2 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={logic.handleCreatePerson}
                disabled={!logic.newPerson.name.trim() || logic.newPersonBusy}
                className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {logic.newPersonBusy ? 'Creating…' : 'Create & select'}
              </button>
            </div>
          </div>
        </div>
      )}

      {logic.showNewCustomer && (
        <div
          className="fixed inset-0 z-[110] bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => { if (!logic.newCustomerBusy) customerClose.requestClose(); }}
        >
          <div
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
                onClick={() => { if (!logic.newCustomerBusy) customerClose.requestClose(); }}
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
                  value={logic.newCustomer.name}
                  onChange={e => logic.setNewCustomer(v => ({ ...v, name: e.target.value }))}
                  onKeyDown={e => { if (e.key === 'Enter') logic.handleCreateCustomer(); }}
                  autoFocus
                  placeholder="Full name"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Title / Role</span>
                <input
                  value={logic.newCustomer.title}
                  onChange={e => logic.setNewCustomer(v => ({ ...v, title: e.target.value }))}
                  placeholder="e.g. Head of Data, Business Partner"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
              <div className="grid grid-cols-2 gap-3">
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Email</span>
                  <input
                    value={logic.newCustomer.email}
                    onChange={e => logic.setNewCustomer(v => ({ ...v, email: e.target.value }))}
                    placeholder="name@company.com"
                    className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                  />
                </label>
                <label className="flex flex-col gap-1 min-w-0">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Phone</span>
                  <input
                    value={logic.newCustomer.phone}
                    onChange={e => logic.setNewCustomer(v => ({ ...v, phone: e.target.value }))}
                    placeholder="+49 ..."
                    className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                  />
                </label>
              </div>
              <label className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-apple-gray-500">Address</span>
                <input
                  value={logic.newCustomer.address}
                  onChange={e => logic.setNewCustomer(v => ({ ...v, address: e.target.value }))}
                  placeholder="City / address"
                  className="text-[13px] rounded-lg border border-apple-gray-300 bg-surface px-2.5 py-2 text-apple-gray-900 focus:border-apple-blue-500 focus:ring-1 focus:ring-apple-blue-500 outline-none"
                />
              </label>
              <p className="text-[11px] text-apple-gray-500">
                The new contact will be assigned to this account and selected on the note.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 px-5 py-3 border-t border-apple-gray-200 bg-apple-gray-50">
              <button
                onClick={() => { if (!logic.newCustomerBusy) logic.setShowNewCustomer(false); }}
                className="text-[13px] font-medium rounded-lg px-3.5 py-2 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={logic.handleCreateCustomer}
                disabled={!logic.newCustomer.name.trim() || logic.newCustomerBusy}
                className="text-[13px] font-medium rounded-lg px-4 py-2 bg-apple-blue-600 text-white hover:bg-apple-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {logic.newCustomerBusy ? 'Creating…' : 'Create & select'}
              </button>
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

      {logic.errorMessage && (
        <ModalDialog
          title="Something went wrong"
          message={logic.errorMessage}
          onConfirm={() => logic.setErrorMessage(null)}
        />
      )}

      {logic.showUndoConfirm && (
        <ModalDialog
          title="Undo AI Rewrite"
          message="You changed the text after applying the rewrite. Undoing puts back the text from before the rewrite and discards those later changes."
          confirmLabel="Undo and discard changes"
          cancelLabel="Keep editing"
          onConfirm={logic.performUndoRewrite}
          onCancel={() => logic.setShowUndoConfirm(false)}
        />
      )}

      {logic.showApplyConfirm && (
        <ModalDialog
          title="Apply AI Rewritten Content"
          message="Replace the current content with the AI rewritten version? You can undo this right after applying. Nothing is saved until you save the note (or autosave runs)."
          confirmLabel="Apply"
          cancelLabel="Cancel"
          onConfirm={logic.confirmApplyRewrite}
          onCancel={() => logic.setShowApplyConfirm(false)}
        />
      )}

      {/* Drawing Canvas Modal */}
      {showDrawingCanvas && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[60] flex items-center justify-center p-4">
          <div className="bg-surface rounded-lg shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-apple-gray-200">
              <h3 className="text-lg font-semibold text-apple-gray-900">Drawing Canvas</h3>
              <button
                onClick={() => setShowDrawingCanvas(false)}
                className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
                title="Close"
              >
                <X className="w-5 h-5 text-apple-gray-600" />
              </button>
            </div>
            <div className="p-4">
              <DrawingCanvas
                onSave={handleDrawingSave}
              />
            </div>
          </div>
        </div>
      )}

      {logic.duplicatePrompt && (
        <DuplicateWarningDialog
          kind={logic.duplicatePrompt.kind}
          matches={logic.duplicatePrompt.matches}
          onUseExisting={logic.duplicatePrompt.useExisting}
          onCreateAnyway={logic.duplicatePrompt.createAnyway}
          onCancel={logic.cancelDuplicatePrompt}
        />
      )}

      {logic.editConflict && (
        <ModalDialog
          title={EDIT_CONFLICT_TITLE}
          message={EDIT_CONFLICT_MESSAGE}
          confirmLabel="Keep my version"
          onConfirm={logic.overwriteAfterConflict}
          secondaryLabel="Reload"
          onSecondary={logic.reloadAfterConflict}
          cancelLabel="Cancel"
          onCancel={logic.dismissEditConflict}
        />
      )}

      {logic.showCloseConfirm && (
        <ModalDialog
          title="Unsaved Changes"
          message="You have unsaved changes. Save them before closing, discard them, or keep editing."
          confirmLabel="Save and close"
          onConfirm={logic.saveAndCloseFromConfirm}
          secondaryLabel="Discard changes"
          onSecondary={logic.confirmClose}
          cancelLabel="Keep editing"
          onCancel={() => logic.setShowCloseConfirm(false)}
        />
      )}

      {pendingAttachDelete && (
        <ModalDialog
          title="Delete attachment"
          message={`Delete "${pendingAttachDelete.name}"? This also removes its text from AI search.`}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={confirmAttachDelete}
          onCancel={() => setPendingAttachDelete(null)}
        />
      )}

      {/* Image lightbox — full-screen black backdrop */}
      {editorLightbox && (
        <div
          className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditorLightbox(null)}
        >
          <button
            onClick={() => setEditorLightbox(null)}
            title="Close (Esc)"
            className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full"
          >
            <X className="w-6 h-6 text-white" />
          </button>
          <img
            src={editorLightbox.src}
            alt={editorLightbox.alt}
            onClick={e => e.stopPropagation()}
            className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}

      {/* File preview modal (pdf / text / markdown) — same shell as bento */}
      {editorPreview && (
        <div className="bento-preview-overlay" style={{ zIndex: 200 }} onClick={() => setEditorPreview(null)}>
          <div className="bento-preview" onClick={e => e.stopPropagation()}>
            <div className="bento-preview-hd">
              <span className="bento-preview-nm">{editorPreview.file.original_filename || editorPreview.file.filename}</span>
              <a className="bento-preview-act" href={getDownloadUrl(editorPreview.file.id)} title="Download" download><Download className="w-4 h-4" /></a>
              <button className="bento-preview-act" title="Close" onClick={() => setEditorPreview(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="bento-preview-bd">
              {editorPreview.mode === 'pdf' && (
                <iframe src={getImageUrl(editorPreview.file.id)} title="PDF preview" />
              )}
              {(editorPreview.mode === 'text' || editorPreview.mode === 'markdown') && editorPreview.loading && (
                <p className="bento-preview-msg">Loading preview…</p>
              )}
              {editorPreview.mode === 'text' && !editorPreview.loading && (
                <pre className="bento-preview-text">{editorPreview.text}</pre>
              )}
              {editorPreview.mode === 'markdown' && !editorPreview.loading && (
                <div className="bento-preview-md">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{editorPreview.text}</ReactMarkdown>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default NoteEditor;
