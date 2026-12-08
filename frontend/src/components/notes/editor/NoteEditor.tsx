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

import { useRef, useState } from 'react';
import { showToast } from '../../common/Toast';
import { X, RefreshCw } from 'lucide-react';
import { describeDraftTime } from '../../../utils/editor/noteDraft';
import { uploadImage, getImageUrl } from '../../../services/api';
import { useDialogClose } from '../../../hooks/useDialogClose';
import { useNoteEditorLogic } from './NoteEditorLogic';
import BubbleNoteEditor from './BubbleNoteEditor';
import { useLayoutContext } from '../../../contexts/LayoutContext';
import { PRODUCT_TAGS } from './NoteEditorTypes';
import { useTagOptions } from '../../../hooks/useTagOptions';
import { groupTagOptions } from '../../../utils/editor/tagOptions';
import type { NoteEditorProps } from './NoteEditorTypes';
import { EDITOR_FILE_ACCEPT, formatServerTime } from './parts/editorConstants';
import { useEditorAttachments } from './parts/useEditorAttachments';
import type { EditorCtx } from './parts/editorContext';
import { EditorMainColumn } from './parts/EditorMainColumn';
import { EditorSideColumn } from './parts/EditorSideColumn';
import { EditorModals } from './parts/EditorModals';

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
        showToast('Please save the note first before adding drawings.', 'warning');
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
      showToast('Failed to save drawing. Please try again.', 'error');
    }
  };
  const attach = useEditorAttachments(note, logic);
  const { attachNoteId, attachments, attachBusy, attachInputRef, contentRef, onAttachPicked, handleAttachDelete, openEditorPreview, handleAttachTranscript, handleAttachVectorize, reloadAttachments, notifyAttachmentsChanged } = attach;
  const ctx: EditorCtx = { ...attach, logic, props, note, bubble, tagOptions, tagMore, setTagMore, tagGroups, personClose, customerClose, showDrawingCanvas, setShowDrawingCanvas, handleDrawingSave, editorKey };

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
      <div role="presentation" className="modal-backdrop" onClick={logic.handleCloseRequest}>
        <div role="presentation" className="modal-content" onClick={(e) => e.stopPropagation()}>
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
            <EditorMainColumn ctx={ctx} />
            </div>
            <div className="ne-side space-y-4">
            <EditorSideColumn ctx={ctx} />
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

      <EditorModals ctx={ctx} />
    </>
  );
}

export default NoteEditor;
