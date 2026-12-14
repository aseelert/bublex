import type { useEditorAttachments } from './useEditorAttachments';
import type { useNoteEditorLogic } from '../NoteEditorLogic';
import type { useDialogClose } from '../../../../hooks/useDialogClose';

/** Everything the editor dialogs (EditorModals) read from NoteEditor's render scope. */
export type EditorCtx = ReturnType<typeof useEditorAttachments> & {
  logic: ReturnType<typeof useNoteEditorLogic>;
  personClose: ReturnType<typeof useDialogClose>;
  customerClose: ReturnType<typeof useDialogClose>;
  showDrawingCanvas: boolean;
  setShowDrawingCanvas: (v: boolean) => void;
  handleDrawingSave: (dataUrl: string) => Promise<void>;
};
