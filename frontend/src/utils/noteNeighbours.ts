/**
 * Direct neighbours of one note (pure, unit tested). Behind the compact "related notes" panel of the
 * Bubble notes list: only the links of the centred note are used, never the whole tree.
 *
 * A link is stored source -> target and reads "target follows source": the source is the earlier
 * note (the tail of the arrow). So for a centre note:
 *   - it is the TARGET of follows / blocks / references: the source is UP (comes from), and the
 *     centre follows / is blocked by / references it;
 *   - it is the SOURCE: the target is DOWN (leads to), and the centre is followed by / blocks /
 *     is referenced by it;
 *   - related and duplicate links have no direction: they go to "also linked".
 */
export type RelationKind = 'follows' | 'blocks' | 'references' | 'duplicate' | 'related';

export interface LinkLite {
  id: number;
  source_note_id: number;
  target_note_id: number;
  link_type: string;
  source_note_title?: string;
  target_note_title?: string;
}

export interface Neighbour {
  noteId: number;
  title: string;
  kind: RelationKind;
  /** The centre note's relation to this note ("Follows", "Blocked by", "Followed by" ...). */
  verb: string;
}

export interface Neighbours {
  up: Neighbour[];
  down: Neighbour[];
  also: Neighbour[];
}

const KINDS: RelationKind[] = ['follows', 'blocks', 'references', 'duplicate', 'related'];

export function kindOf(type: string): RelationKind {
  return (KINDS as string[]).includes(type) ? (type as RelationKind) : 'related';
}

export function verbFor(kind: RelationKind, centreIsSource: boolean): string {
  switch (kind) {
    case 'follows': return centreIsSource ? 'Followed by' : 'Follows';
    case 'blocks': return centreIsSource ? 'Blocks' : 'Blocked by';
    case 'references': return centreIsSource ? 'Referenced by' : 'References';
    case 'duplicate': return 'Duplicate';
    default: return 'Related';
  }
}

export function neighboursOf(noteId: number, links: LinkLite[]): Neighbours {
  const out: Neighbours = { up: [], down: [], also: [] };
  const seen = new Set<string>();
  for (const link of links) {
    const centreIsSource = link.source_note_id === noteId;
    const centreIsTarget = link.target_note_id === noteId;
    if (!centreIsSource && !centreIsTarget) continue;
    if (centreIsSource && centreIsTarget) continue;
    const kind = kindOf(link.link_type);
    const otherId = centreIsSource ? link.target_note_id : link.source_note_id;
    const title = (centreIsSource ? link.target_note_title : link.source_note_title) || `Note #${otherId}`;
    const band: keyof Neighbours = kind === 'related' || kind === 'duplicate' ? 'also' : centreIsSource ? 'down' : 'up';
    const key = `${band}:${otherId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out[band].push({ noteId: otherId, title, kind, verb: verbFor(kind, centreIsSource) });
  }
  return out;
}

export function hasNeighbours(n: Neighbours): boolean {
  return n.up.length + n.down.length + n.also.length > 0;
}

/** Text parts of the quiet line under a card: closest upstream note, number downstream, number linked. */
export function summaryParts(n: Neighbours): { up: Neighbour | null; down: number; also: number } {
  return { up: n.up[0] ?? null, down: n.down.length, also: n.also.length };
}

/** First `limit` rows of a band and how many are hidden behind "+n". */
export function visibleRows<T>(rows: T[], limit: number, showAll: boolean): { shown: T[]; hidden: number } {
  if (showAll || rows.length <= limit) return { shown: rows, hidden: 0 };
  return { shown: rows.slice(0, limit), hidden: rows.length - limit };
}
