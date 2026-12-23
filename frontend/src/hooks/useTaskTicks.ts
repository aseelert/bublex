/**
 * Ticking checkboxes in the reading view. A tick shows at once and is saved in the background; ticks made while a
 * save runs go out together in the next one. Every save names the version it is based on, so a change made elsewhere
 * is never overwritten: the tick is dropped, the current note is shown and the user is told.
 */
import { useCallback, useRef, useState } from 'react';
import { updateNote } from '../services/api';
import { showToast } from '../components/common/Toast';
import { parseEditConflict } from '../utils/editConflict';
import { setTaskChecked } from '../utils/notes/taskLines';
import type { Note } from '../types';

interface Draft { id: number; content: string; updatedAt: string; saving: boolean }

export function useTaskTicks(note: Note | null, onSaved: (note: Note) => void) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  const openId = useRef<number | undefined>(undefined);
  openId.current = note?.id;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const save = useCallback(async (d: Draft) => {
    d.saving = true;
    const finish = (current?: Note) => {
      if (draftRef.current === d) {
        draftRef.current = null;
        setDraft(null);
      }
      if (current && openId.current === d.id) onSavedRef.current(current); // never bring back a note the user left
    };
    try {
      for (;;) {
        const sent = d.content;
        const saved = await updateNote(d.id, { content: sent, expected_updated_at: d.updatedAt });
        d.updatedAt = saved.updated_at;
        if (d.content === sent) return finish(saved);
      }
    } catch (error) {
      const conflict = parseEditConflict<Note>(error);
      finish(conflict?.current ?? undefined);
      showToast(conflict ? 'This note was changed elsewhere. The current text is shown; please tick again.' : 'The checkbox could not be saved.', 'error');
    }
  }, []);

  const toggle = useCallback((line: number, checked: boolean) => {
    if (!note) return;
    let d = draftRef.current;
    if (!d || d.id !== note.id) d = { id: note.id, content: note.content ?? '', updatedAt: note.updated_at, saving: false };
    const content = setTaskChecked(d.content, line, checked);
    if (content === null) return;
    d.content = content;
    draftRef.current = d;
    setDraft({ ...d });
    if (!d.saving) void save(d);
  }, [note, save]);

  return { content: draft && draft.id === note?.id ? draft.content : note?.content, toggle };
}
