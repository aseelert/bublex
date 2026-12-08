// "Suggested" panel inside the Related Notes box: similar notes with Link / Dismiss cards.
import { useEffect, useState } from 'react';
import { Sparkles, Check, X } from 'lucide-react';
import AiBubbles from '../../common/AiBubbles';
import { getRelatedNotes, createNoteLink, type RelatedSuggestion } from '../../../services/api/note-links.api';
import { dismissSuggestion, getDismissed, visibleSuggestions } from '../../../utils/notes/relatedDismissed';

interface Props {
  noteId: number;
  isSensitive?: boolean;
  /** Called after a suggestion became a real link, so the list above reloads. */
  onLinked: () => void;
  goToNote: (id: number) => void;
}

export default function RelatedSuggestions({ noteId, isSensitive, onLinked, goToNote }: Props) {
  const [items, setItems] = useState<RelatedSuggestion[] | null>(null);
  const [dismissed, setDismissed] = useState<number[]>(() => getDismissed(noteId));
  const [busy, setBusy] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    setDismissed(getDismissed(noteId));
    if (isSensitive) { setItems([]); return () => { active = false; }; }
    setItems(null);
    getRelatedNotes(noteId, 5)
      .then(d => { if (active) setItems(d.suggestions); })
      .catch(() => { if (active) setItems([]); });
    return () => { active = false; };
  }, [noteId, isSensitive]);

  const accept = async (s: RelatedSuggestion) => {
    setBusy(s.note_id);
    try {
      await createNoteLink(noteId, { target_note_id: s.note_id, link_type: 'related' });
      setItems(cur => (cur ?? []).filter(i => i.note_id !== s.note_id));
      onLinked();
    } catch { /* keep the card; the user can try again */ }
    setBusy(null);
  };

  const dismiss = (s: RelatedSuggestion) => setDismissed(dismissSuggestion(noteId, s.note_id));

  if (isSensitive) return null;
  if (items === null) {
    return (
      <div className="px-1.5 pt-1" aria-busy="true">
        <AiBubbles variant="field" label="Looking for similar notes…" />
      </div>
    );
  }
  const shown = visibleSuggestions(items, dismissed);
  if (shown.length === 0) return null;

  return (
    <div className="mt-1 px-1.5" data-testid="related-suggestions">
      <div className="flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-wide text-apple-gray-500 pb-1">
        <Sparkles className="w-3 h-3" /> Suggested
      </div>
      {shown.map(s => (
        <div key={s.note_id} className="group flex items-center gap-2 p-2 rounded-lg border border-dashed border-apple-gray-200 mb-1">
          <button
            onClick={() => goToNote(s.note_id)}
            title={`Open: ${s.title}`}
            className="text-[13px] text-apple-gray-800 hover:text-apple-blue-700 hover:underline text-left leading-snug flex-1 min-w-0 [overflow-wrap:anywhere]"
          >
            {s.title}
          </button>
          <button
            onClick={() => accept(s)}
            disabled={busy === s.note_id}
            title="Link this note (type: related)"
            aria-label={`Link ${s.title}`}
            className="flex-shrink-0 w-5 h-5 rounded flex items-center justify-center text-apple-blue-600 hover:bg-apple-blue-50 disabled:opacity-40"
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => dismiss(s)}
            title="Not related, hide this suggestion"
            aria-label={`Dismiss ${s.title}`}
            className="flex-shrink-0 w-5 h-5 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-50"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
