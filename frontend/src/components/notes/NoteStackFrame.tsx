import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, CornerDownRight, GitBranch, Layers, Link2, Unlink } from 'lucide-react';
import { relationCounts, STACKED, type StackEntry } from '../../utils/notes/noteStacks';
import type { Note } from '../../types';

/**
 * A stack of notes in the notes list: a soft frame around the top note, the notes under it shown as paper
 * edges while folded, and listed under the top note (each with "under <note>" and Take out) when open.
 * Only groups cards: the notes, their text and their versions are not changed.
 *
 * `related` (feature flag "Related-note stacks"): the frame holds a related group, notes joined by links
 * (follows, related ...). Folded it names how many and which kinds; open, each note says how it hangs on the
 * note above it ("follows <b>Workshop</b>"). Take out only shows for notes that are stacked under their parent.
 */
const KIND_LABEL: Record<string, string> = {
  follows: 'follows', blocks: 'blocks', references: 'references', related: 'related', duplicate: 'duplicate', [STACKED]: 'stacked',
};

export default function NoteStackFrame({
  head,
  entries,
  open,
  selected,
  onToggle,
  renderCard,
  titleOf,
  onTakeOut,
  related = false,
  neighbours,
}: {
  head: Note;
  entries: StackEntry<Note>[];
  open: boolean;
  selected: boolean;
  onToggle: () => void;
  renderCard: (note: Note) => ReactNode;
  titleOf: (id: number) => string;
  onTakeOut: (note: Note) => void;
  related?: boolean;
  /**
   * Opened related group: cards whose related-notes line only repeats the thread hide it (`hidden`); for them a
   * "Linked notes" button on the group header (top note) or on the card's row opens the neighbours panel instead.
   */
  neighbours?: { hidden: (noteId: number) => boolean; openFor: number | null; onToggle: (noteId: number) => void };
}) {
  const NeighboursBtn = ({ note }: { note: Note }) => (neighbours && neighbours.hidden(note.id) ? (
    <button type="button" className={`nstack-nb${neighbours.openFor === note.id ? ' is-on' : ''}`} onClick={() => neighbours.onToggle(note.id)}
      aria-expanded={neighbours.openFor === note.id} title="Show the notes linked to this note" aria-label={`Show the notes linked to ${note.title}`}>
      <Link2 aria-hidden="true" /> Linked
    </button>
  ) : null);
  const more = entries.length;
  const kinds = related ? relationCounts(entries) : [];
  const ToggleIcon = related ? GitBranch : Layers;
  const foldedText = related
    ? `${more} related ${more === 1 ? 'note' : 'notes'}`
    : `${more} more in this stack`;
  return (
    <div
      className={`nstack${related ? ' is-related' : ''}${open ? ' is-open' : ''}${selected ? ' is-selected' : ''}`}
      data-testid="note-stack"
      data-related={related ? 'true' : undefined}
      data-stack-head={head.id}
      role="group"
      aria-label={related ? `${more + 1} related notes, first note ${head.title}` : `Stack of ${more + 1} notes, top note ${head.title}`}
    >
      <div className="nstack-top">{renderCard(head)}</div>
      {!open && (
        <div className="nstack-pile" aria-hidden="true">
          {more > 1 && <i />}
          <i />
        </div>
      )}
      <div className="nstack-headrow">
        <button type="button" className="nstack-toggle" onClick={onToggle} aria-expanded={open}
          title={related
            ? (open ? 'Fold the related notes' : `Show the ${more} related ${more === 1 ? 'note' : 'notes'} as a thread`)
            : (open ? 'Fold the stack' : `Show the ${more} ${more === 1 ? 'note' : 'notes'} under it`)}>
          <ToggleIcon className="nstack-ic" />
          <span>{open ? (related ? 'Fold related notes' : 'Fold stack') : foldedText}</span>
          {!open && kinds.length > 0 && (
            <span className="nstack-kinds" aria-hidden="true">
              {kinds.map(({ type, count }) => (
                <i key={type} className={`nstack-kind k-${type}`}>{KIND_LABEL[type] ?? type}{count > 1 ? ` ${count}` : ''}</i>
              ))}
            </span>
          )}
          {open ? <ChevronDown className="nstack-chev" /> : <ChevronRight className="nstack-chev" />}
        </button>
        {open && <NeighboursBtn note={head} />}
      </div>
      {open && (
        <div className="nstack-list">
          {entries.map(({ note, depth, parentId, relation }) => {
            const label = relation?.label ?? 'under';
            const canTakeOut = !relation || relation.under;
            return (
            <div key={note.id} className="nstack-entry" data-link-type={relation?.type ?? STACKED} style={{ ['--d' as string]: Math.min(depth - 1, 3) }}>
              <div className="nstack-under">
                <CornerDownRight className="nstack-under-ic" aria-hidden="true" />
                <span className="nstack-under-text" title={`${label[0].toUpperCase()}${label.slice(1)} ${titleOf(parentId)}`}>{label} <b>{titleOf(parentId)}</b></span>
                <NeighboursBtn note={note} />
                {canTakeOut && (
                  <button type="button" className="nstack-out" onClick={() => onTakeOut(note)}
                    title="Take this note out of the stack" aria-label={`Take ${note.title} out of the stack`}>
                    <Unlink aria-hidden="true" /> Take out
                  </button>
                )}
              </div>
              {renderCard(note)}
            </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
