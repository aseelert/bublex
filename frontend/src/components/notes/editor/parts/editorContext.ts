import type { Dispatch, SetStateAction } from 'react';
import type { useEditorAttachments } from './useEditorAttachments';
import type { useNoteEditorLogic } from '../NoteEditorLogic';
import type { useDialogClose } from '../../../../hooks/useDialogClose';
import type { NoteEditorProps } from '../NoteEditorTypes';
import type { Note } from '../../../../types';

/** Everything the extracted editor parts read from NoteEditor's render scope. */
export type EditorCtx = ReturnType<typeof useEditorAttachments> & {
  logic: ReturnType<typeof useNoteEditorLogic>;
  props: NoteEditorProps;
  note: Note | null | undefined;
  bubble: boolean;
  tagOptions: any;
  tagMore: boolean;
  setTagMore: Dispatch<SetStateAction<boolean>>;
  tagGroups: any;
  personClose: ReturnType<typeof useDialogClose>;
  customerClose: ReturnType<typeof useDialogClose>;
  showDrawingCanvas: boolean;
  setShowDrawingCanvas: (v: boolean) => void;
  handleDrawingSave: (dataUrl: string) => Promise<void>;
  editorKey: string;
};
