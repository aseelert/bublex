import type { Note } from '../../types';

/** The loaded note, unless the one shown is a later version of it: a slow answer must not undo a saved change. */
export function newerNote(shown: Note | null | undefined, loaded: Note): Note {
  return shown && shown.id === loaded.id && Date.parse(shown.updated_at) > Date.parse(loaded.updated_at) ? shown : loaded;
}
