// Attachment state and handlers of the Insights-layout note editor (moved verbatim from NoteEditor.tsx).
import { useRef, useState, useEffect } from 'react';
import { showToast } from '../../../common/Toast';
import { getImageUrl, uploadFile, getNoteImages, setImageVectorize, setImageTranscript, getFileText, deleteImage, type NoteImage } from '../../../../services/api';
import { useEscapeClose } from '../../../../hooks/useDialogClose';
import { useNoteEditorLogic } from '../NoteEditorLogic';
import type { Note } from '../../../../types';

type EditorLogic = ReturnType<typeof useNoteEditorLogic>;

export function useEditorAttachments(note: Note | null | undefined, logic: EditorLogic) {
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
      showToast(`Upload failed: ${file.name}. Check the file type is allowed.`, 'error');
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

  return {
    attachNoteId,
    contentRef,
    attachInputRef,
    attachments,
    setAttachments,
    attachBusy,
    setAttachBusy,
    pendingAttachDelete,
    setPendingAttachDelete,
    editorPreview,
    setEditorPreview,
    editorLightbox,
    setEditorLightbox,
    reloadAttachments,
    shouldAutoVectorize,
    handleAttachUpload,
    notifyAttachmentsChanged,
    onAttachPicked,
    handleAttachDelete,
    confirmAttachDelete,
    openEditorPreview,
    handleAttachTranscript,
    handleAttachVectorize,
  };
}
