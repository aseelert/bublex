// Suggested related notes inside the Bubble "Related Notes" tile: notes close in meaning that are not linked
// yet, with why (match strength, other account) and the score, Link (creates a "related" link) and Hide.
// Titles only: the API never returns note content, and a sensitive open note gets no suggestions at all.
import { useEffect, useRef, useState } from 'react';
import { Sparkles, Plus, EyeOff, RotateCcw } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import { showUndoToast } from '../common/UndoToast';
import { getRelatedNotes, createNoteLink, type RelatedSuggestion } from '../../services/api/note-links.api';
import {
  clearDismissed, dismissSuggestion, emptyText, getDismissed, scorePercent, suggestionReason, visibleSuggestions,
} from '../../utils/notes/relatedDismissed';
import { germanDate } from '../../utils/noteMerge';

interface Props {
  noteId: number;
  accountId: number;
  isSensitive?: boolean;
  /** Called after a suggestion became a real link, so the linked list above reloads. */
  onLinked: () => void;
  /** Opens a suggested note (it may belong to another account). */
  onOpen: (noteId: number, accountId: number) => void;
  /** Changes when the note's links change (a link removed above makes that note suggestable again). */
  refreshKey?: number | string;
}

const LIMIT = 5;

export default function RelatedSuggestions({ noteId, accountId, isSensitive, onLinked, onOpen, refreshKey }: Props) {
  const [items, setItems] = useState<RelatedSuggestion[] | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  // "words" while search by meaning is off (#114): found by shared tags and words, no similarity to show
  const [mode, setMode] = useState<string>('meaning');
  const [failed, setFailed] = useState(false);
  const [dismissed, setDismissed] = useState<number[]>(() => getDismissed(noteId));
  const [busy, setBusy] = useState<number | null>(null);
  const [reload, setReload] = useState(0);
  const shownFor = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    setDismissed(getDismissed(noteId));
    setFailed(false);
    if (isSensitive) { setItems([]); setReason('sensitive_note'); return () => { active = false; }; }
    // a new note starts with the bubbles; a refresh of the same note keeps the list until the answer is there
    if (shownFor.current !== noteId) { setItems(null); setReason(null); }
    shownFor.current = noteId;
    // ask for a few more than shown, so hidden suggestions leave room for the next ones
    // only notes of the same account: a suggestion from another customer is noise here
    getRelatedNotes(noteId, LIMIT * 2, true)
      .then(d => { if (active) { setItems(d.suggestions.filter(s => s.account_id === accountId)); setReason(d.reason); setMode(d.mode ?? 'meaning'); } })
      .catch(() => { if (active) { setItems([]); setFailed(true); } });
    return () => { active = false; };
  }, [noteId, accountId, isSensitive, reload, refreshKey]);

  const link = async (s: RelatedSuggestion) => {
    setBusy(s.note_id);
    try {
      await createNoteLink(noteId, { target_note_id: s.note_id, link_type: 'related' });
      setItems(cur => (cur ?? []).filter(i => i.note_id !== s.note_id));
      onLinked();
    } catch { /* keep the suggestion; the user can try again */ }
    setBusy(null);
  };

  const hide = (s: RelatedSuggestion) => {
    const before = getDismissed(noteId);
    setDismissed(dismissSuggestion(noteId, s.note_id));
    showUndoToast({
      message: `Hid the suggestion "${s.title}" for this note.`,
      onUndo: () => {
        const restored = before.filter(id => id !== s.note_id);
        clearDismissed(noteId);
        restored.forEach(id => dismissSuggestion(noteId, id));
        setDismissed(getDismissed(noteId));
      },
    });
  };

  const showHidden = () => { clearDismissed(noteId); setDismissed([]); };

  const shown = items ? visibleSuggestions(items, dismissed).slice(0, LIMIT) : [];
  const hiddenHere = items ? items.filter(i => dismissed.includes(i.note_id)).length : 0;

  return (
    <div className="bx-sugg" data-testid="related-suggestions" aria-label="Suggested related notes" role="region">
      <div className="bx-sugg-h">
        <Sparkles className="bx-sugg-ic" aria-hidden="true" />
        <span>Suggested{items && shown.length > 0 ? ` · ${shown.length}` : ''}</span>
        {hiddenHere > 0 && (
          <button type="button" className="bx-sugg-unhide" onClick={showHidden}
            title={`Show the ${hiddenHere} hidden ${hiddenHere === 1 ? 'suggestion' : 'suggestions'} again`}>
            <RotateCcw aria-hidden="true" /> {hiddenHere} hidden
          </button>
        )}
      </div>
      {items === null ? (
        <div className="bx-sugg-wait" aria-busy="true">
          <AiBubbles variant="field" label="Looking for similar notes…" />
        </div>
      ) : shown.length === 0 ? (
        <p className="bento-empty-line bx-sugg-empty">
          {failed ? 'Suggestions could not be loaded.' : emptyText(reason, hiddenHere > 0)}
          {failed && <button type="button" className="bx-sugg-retry" onClick={() => setReload(n => n + 1)}>Try again</button>}
        </p>
      ) : (
        <ul className="bx-sugg-list">
          {shown.map(s => {
            const pct = scorePercent(s.score);
            const why = suggestionReason(s, accountId, mode);
            return (
              <li key={s.note_id} className="bx-sugg-card" data-testid="related-suggestion">
                <div className="bx-sugg-top">
                  <span className="bx-sugg-tx">
                    <button type="button" className="bx-sugg-open" onClick={() => onOpen(s.note_id, s.account_id)} title={`Open: ${s.title}`}>
                      {s.title}
                    </button>
                    <small className="bx-sugg-why">{why}{s.created_at ? ` · ${germanDate(s.created_at)}` : ''}</small>
                  </span>
                  {mode !== 'words' && (
                    <span className="bx-sugg-score" title={`Similarity ${pct} % (how close the meaning is)`} aria-label={`Similarity ${pct} percent`}>
                      {pct}%
                    </span>
                  )}
                </div>
                {s.shared && s.shared.length > 0 && (
                  <div className="bx-sugg-shared" aria-label="Shared with this note">
                    {s.shared.map(f => (
                      <span key={`${f.kind}-${f.label}`} className={`bx-sugg-chip k-${f.kind}`} title={`${f.kind === 'person' ? 'Person' : f.kind === 'tag' ? 'Tag' : 'Product'} in both notes`}>{f.label}</span>
                    ))}
                  </div>
                )}
                <div className="bx-sugg-acts">
                  <button type="button" className="bx-sugg-link" onClick={() => void link(s)} disabled={busy === s.note_id}
                    title="Link this note to the open note (type: related)" aria-label={`Link ${s.title}`}>
                    {busy === s.note_id ? <AiBubbles /> : <><Plus aria-hidden="true" />Link</>}
                  </button>
                  <button type="button" className="bx-sugg-hide" onClick={() => hide(s)}
                    title="Not related: hide this suggestion for this note" aria-label={`Hide suggestion ${s.title}`}>
                    <EyeOff aria-hidden="true" />Hide
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
