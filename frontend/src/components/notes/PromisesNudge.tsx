/**
 * Hosts the promises review card for a note and shows the small, non-blocking prompt "3 promises found - review"
 * after the note was saved with open checkboxes or a next-steps section. The prompt asks the server WITHOUT the AI
 * (instant); the "Find promises" button (event `note-find-promises`) opens the card with the AI search.
 */
import { useEffect, useRef, useState } from 'react';
import { Handshake, X } from 'lucide-react';
import { findNotePromises, type NotePromises } from '../../services/api/ai-operations.api';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { mightHavePromises } from '../../utils/promises/promises';
import PromisesCard from './PromisesCard';

export const FIND_PROMISES_EVENT = 'note-find-promises';

interface Props {
  note: { id: number; account_id: number; content?: string | null; updated_at?: string | null; is_sensitive?: boolean };
  onCreated?: (count: number) => void;
}

export default function PromisesNudge({ note, onCreated }: Props) {
  const enabled = useFeatureFlags()('promises_tracker');
  const [open, setOpen] = useState<{ quick: boolean; initial: NotePromises | null } | null>(null);
  const [found, setFound] = useState<NotePromises | null>(null);
  const seen = useRef<{ id: number; updated: string | null | undefined } | null>(null);

  // A different note: forget the prompt
  useEffect(() => { setFound(null); setOpen(null); }, [note.id]);

  // The note was saved while it is open: look (without AI) whether it now holds promises
  useEffect(() => {
    const prev = seen.current;
    seen.current = { id: note.id, updated: note.updated_at };
    if (!enabled || note.is_sensitive || !prev || prev.id !== note.id || prev.updated === note.updated_at) return;
    if (!mightHavePromises(note.content)) { setFound(null); return; }
    let live = true;
    findNotePromises(note.id, false)
      .then((r) => { if (live) setFound(r.promises.length > 0 ? r : null); })
      .catch(() => { if (live) setFound(null); });
    return () => { live = false; };
  }, [note.id, note.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const on = (e: Event) => {
      if ((e as CustomEvent).detail?.noteId === note.id) setOpen({ quick: false, initial: null });
    };
    window.addEventListener(FIND_PROMISES_EVENT, on);
    return () => window.removeEventListener(FIND_PROMISES_EVENT, on);
  }, [note.id]);

  if (!enabled || note.is_sensitive) return null;
  const n = found?.promises.length ?? 0;
  return (
    <>
      {found && n > 0 && !open && (
        <div className="pr-nudge" role="status">
          <Handshake className="w-3.5 h-3.5" aria-hidden="true" />
          <span className="pr-nudge-t">{n} {n === 1 ? 'promise' : 'promises'} found</span>
          <button onClick={() => setOpen({ quick: true, initial: found })}>Review</button>
          <button className="x" onClick={() => setFound(null)} aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {open && (
        <PromisesCard
          noteId={note.id}
          accountId={note.account_id}
          initial={open.initial}
          quickFirst={open.quick}
          onClose={() => setOpen(null)}
          onCreated={(c) => { setFound(null); onCreated?.(c); }}
        />
      )}
    </>
  );
}
