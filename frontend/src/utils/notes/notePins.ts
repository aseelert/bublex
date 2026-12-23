/** Pinned notes in the notes list (pure, unit tested). */

/** Pinned items first, both parts in the order they came. */
export function pinnedFirst<T>(items: T[], isPinned: (item: T) => boolean): { pinned: T[]; rest: T[] } {
  return { pinned: items.filter(isPinned), rest: items.filter(i => !isPinned(i)) };
}

/**
 * New custom order after a drag among the notes that are not pinned. The list shows pinned notes on top, but a
 * pinned note keeps its own place in the custom order, so it is back there when it is unpinned.
 * Returns null when the two notes cannot swap places (one is pinned or unknown).
 */
export function reorderUnpinned<N extends { id: number; position: number; is_pinned?: boolean }>(
  notes: N[], activeId: number, overId: number,
): N[] | null {
  const own = [...notes].sort((a, b) => a.position - b.position);
  const free = own.filter(n => !n.is_pinned);
  const from = free.findIndex(n => n.id === activeId);
  const to = free.findIndex(n => n.id === overId);
  if (from < 0 || to < 0) return null;
  const [moved] = free.splice(from, 1);
  free.splice(to, 0, moved);
  let next = 0;
  return own.map(n => (n.is_pinned ? n : free[next++]));
}
