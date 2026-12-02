/**
 * Note Operations Hook
 * Business logic for note CRUD operations
 */
import { useCallback } from 'react';
import { createNote, updateNote, deleteNote, getNote } from '../../services/api';
import type { Note, NoteCreate, NoteUpdate } from '../../types';

export const useNoteOperations = (_accountId?: number) => {
  const handleCreateNote = useCallback(async (noteData: NoteCreate): Promise<Note> => {
    return await createNote(noteData);
  }, []);

  const handleUpdateNote = useCallback(async (noteId: number, noteData: NoteUpdate): Promise<Note> => {
    return await updateNote(noteId, noteData);
  }, []);

  const handleDeleteNote = useCallback(async (noteId: number): Promise<void> => {
    await deleteNote(noteId);
  }, []);

  const handleGetNote = useCallback(async (noteId: number): Promise<Note> => {
    return await getNote(noteId);
  }, []);

  return {
    createNote: handleCreateNote,
    updateNote: handleUpdateNote,
    deleteNote: handleDeleteNote,
    getNote: handleGetNote,
  };
};
