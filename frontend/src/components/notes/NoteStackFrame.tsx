import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, CornerDownRight, Layers, Unlink } from 'lucide-react';
import type { StackEntry } from '../../utils/notes/noteStacks';
import type { Note } from '../../types';

/**
 * A stack of notes in the notes list: a soft frame around the top note, the notes under it shown as paper
 * edges while folded, and listed under the top note (each with "under <note>" and Take out) when open.
 * Only groups cards: the notes, their text and their versions are not changed.
 */
export default function NoteStackFrame({
  head,
  entries,
  open,
  selected,
  onToggle,
  renderCard,
  titleOf,
  onTakeOut,
}: {
  head: Note;
  entries: StackEntry<Note>[];
  open: boolean;
  selected: boolean;
  onToggle: () => void;
  renderCard: (note: Note) => ReactNode;
  titleOf: (id: number) => string;
  onTakeOut: (note: Note) => void;
}) {
  const more = entries.length;
  return (
    <div
      className={`nstack${open ? ' is-open' : ''}${selected ? ' is-selected' : ''}`}
      data-testid="note-stack"
      data-stack-head={head.id}
      role="group"
      aria-label={`Stack of ${more + 1} notes, top note ${head.title}`}
    >
      <div className="nstack-top">{renderCard(head)}</div>
      {!open && (
        <div className="nstack-pile" aria-hidden="true">
          {more > 1 && <i />}
          <i />
        </div>
      )}
      <button type="button" className="nstack-toggle" onClick={onToggle} aria-expanded={open}
        title={open ? 'Fold the stack' : `Show the ${more} ${more === 1 ? 'note' : 'notes'} under it`}>
        <Layers className="nstack-ic" />
        <span>{open ? 'Fold stack' : `${more} more in this stack`}</span>
        {open ? <ChevronDown className="nstack-chev" /> : <ChevronRight className="nstack-chev" />}
      </button>
      {open && (
        <div className="nstack-list">
          {entries.map(({ note, depth, parentId }) => (
            <div key={note.id} className="nstack-entry" style={{ ['--d' as string]: Math.min(depth - 1, 3) }}>
              <div className="nstack-under">
                <CornerDownRight className="nstack-under-ic" aria-hidden="true" />
                <span className="nstack-under-text" title={`Under ${titleOf(parentId)}`}>under <b>{titleOf(parentId)}</b></span>
                <button type="button" className="nstack-out" onClick={() => onTakeOut(note)}
                  title="Take this note out of the stack" aria-label={`Take ${note.title} out of the stack`}>
                  <Unlink aria-hidden="true" /> Take out
                </button>
              </div>
              {renderCard(note)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
