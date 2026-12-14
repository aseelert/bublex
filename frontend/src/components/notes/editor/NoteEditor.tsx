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
import { uploadImage, getImageUrl } from '../../../services/api';
import { useDialogClose } from '../../../hooks/useDialogClose';
import { useNoteEditorLogic } from './NoteEditorLogic';
import BubbleNoteEditor from './BubbleNoteEditor';
import type { NoteEditorProps } from './NoteEditorTypes';
import { EDITOR_FILE_ACCEPT } from './parts/editorConstants';
import { useEditorAttachments } from './parts/useEditorAttachments';
import type { EditorCtx } from './parts/editorContext';
import { EditorModals } from './parts/EditorModals';

function NoteEditor(props: NoteEditorProps) {
  const logic = useNoteEditorLogic(props);
  // The editor itself is BubbleNoteEditor.tsx; this wrapper holds the shared state and the dialogs (parts/EditorModals.tsx).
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
  const ctx: EditorCtx = { ...attach, logic, personClose, customerClose, showDrawingCanvas, setShowDrawingCanvas, handleDrawingSave };

  return (
    <>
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

      <EditorModals ctx={ctx} />
    </>
  );
}

export default NoteEditor;
