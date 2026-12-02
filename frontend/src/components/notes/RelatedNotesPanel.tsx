import { useState } from 'react';
import { ArrowLeft, ArrowUp, ArrowDown, X, GitBranch } from 'lucide-react';
import { hasNeighbours, summaryParts, visibleRows, type Neighbour, type Neighbours } from '../../utils/noteNeighbours';

/**
 * Bubble notes list: the quiet line under a card and the compact panel with the direct neighbours
 * of one note (comes from, this note, leads to, also linked). Pure view; the logic is in
 * utils/noteNeighbours.ts.
 */

export function RelatedLine({ neighbours, open, onClick }: { neighbours: Neighbours; open: boolean; onClick: () => void }) {
  if (!hasNeighbours(neighbours)) return null;
  const { up, down, also } = summaryParts(neighbours);
  return (
    <button type="button" className={`bx-relline${open ? ' is-open' : ''}`} onClick={onClick} aria-expanded={open}
      title="Show the notes linked to this note">
      {up && <span className="bx-rl-up"><ArrowUp /> {up.verb} <b>{up.title}</b></span>}
      {down > 0 && <span><ArrowDown /> {down} next</span>}
      {also > 0 && <span>≈ {also} linked</span>}
    </button>
  );
}

function Row({ n, onPick }: { n: Neighbour; onPick: (id: number) => void }) {
  return (
    <button type="button" className="bx-relrow" onClick={() => onPick(n.noteId)} title={n.title}>
      <span className={`bx-pill k-${n.kind}`}>{n.verb}</span>
      <span className="t">{n.title}</span>
    </button>
  );
}

function Band({ label, rows, onPick }: { label: string; rows: Neighbour[]; onPick: (id: number) => void }) {
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const { shown, hidden } = visibleRows(rows, 2, all);
  return (
    <div className="bx-band">
      <div className="bx-bandl">{label}</div>
      {shown.map(n => <Row key={n.noteId} n={n} onPick={onPick} />)}
      {hidden > 0 && <button type="button" className="bx-more" onClick={() => setAll(true)}>+{hidden}</button>}
    </div>
  );
}

export default function RelatedNotesPanel({
  centreTitle, neighbours, canBack, onBack, onPick, onOpenLineage, onClose,
}: {
  centreTitle: string;
  neighbours: Neighbours;
  canBack: boolean;
  onBack: () => void;
  onPick: (noteId: number) => void;
  onOpenLineage: () => void;
  onClose: () => void;
}) {
  const [allAlso, setAllAlso] = useState(false);
  const { shown, hidden } = visibleRows(neighbours.also, 4, allAlso);
  return (
    <div className="bx-rel" role="region" aria-label="Related notes">
      <div className="bx-reltop">
        {canBack && <button type="button" className="bx-relbtn" onClick={onBack} title="Back one step"><ArrowLeft /> back</button>}
        <button type="button" className="bx-relbtn" onClick={onOpenLineage} title="Open the full lineage graph"><GitBranch /> Open full lineage</button>
        <button type="button" className="bx-relx" onClick={onClose} aria-label="Close"><X /></button>
      </div>
      <Band label="Comes from" rows={neighbours.up} onPick={onPick} />
      <div className="bx-band">
        <div className="bx-bandl">This note</div>
        <div className="bx-relrow is-this"><span className="t">{centreTitle}</span></div>
      </div>
      <Band label="Leads to" rows={neighbours.down} onPick={onPick} />
      {neighbours.also.length > 0 && (
        <div className="bx-band">
          <div className="bx-bandl">Also linked</div>
          <div className="bx-chips">
            {shown.map(n => (
              <button key={n.noteId} type="button" className={`bx-pill k-${n.kind} chip`} onClick={() => onPick(n.noteId)} title={`${n.verb}: ${n.title}`}>
                {n.title}
              </button>
            ))}
            {hidden > 0 && <button type="button" className="bx-more" onClick={() => setAllAlso(true)}>+{hidden}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
