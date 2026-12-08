/**
 * Pure helpers for the virtualized lists (react-window): row flattening, offsets and the
 * sticky group header. Kept free of React so they can be unit tested.
 *
 * Lists with fewer rows than VIRTUALIZE_THRESHOLD are rendered the plain way, so small
 * workspaces keep exactly the DOM and behaviour they had before virtualization.
 */

/** Row count from which a list switches to windowed rendering. */
export const VIRTUALIZE_THRESHOLD = 60;

export function shouldVirtualize(rowCount: number, threshold: number = VIRTUALIZE_THRESHOLD): boolean {
  return rowCount >= threshold;
}

export type GroupedRow<T> =
  | { kind: 'header'; key: string; group: string; count: number; collapsed: boolean }
  | { kind: 'item'; key: string; group: string; item: T };

/**
 * Flatten `[group, items]` pairs into one row list: a header row per group followed by its
 * items. Items of a collapsed group are omitted (the header stays, with the full count).
 */
export function flattenGroups<T>(
  groups: ReadonlyArray<readonly [string, readonly T[]]>,
  collapsed: ReadonlySet<string>,
  itemKey: (item: T) => string | number,
): GroupedRow<T>[] {
  const rows: GroupedRow<T>[] = [];
  for (const [group, items] of groups) {
    const isCollapsed = collapsed.has(group);
    rows.push({ kind: 'header', key: `h:${group}`, group, count: items.length, collapsed: isCollapsed });
    if (isCollapsed) continue;
    for (const item of items) {
      rows.push({ kind: 'item', key: `i:${itemKey(item)}`, group, item });
    }
  }
  return rows;
}

/** Top offset of every row plus the total height, for rows with known heights. */
export function rowOffsets(rowCount: number, heightOf: (index: number) => number): { offsets: number[]; total: number } {
  const offsets: number[] = new Array(rowCount);
  let acc = 0;
  for (let i = 0; i < rowCount; i++) {
    offsets[i] = acc;
    acc += heightOf(i);
  }
  return { offsets, total: acc };
}

/**
 * The group header that should stick to the top of the viewport at `scrollTop`: the last
 * header at or above the scroll position. `translateY` pushes it out (negative) while the
 * next header scrolls in underneath, like `position: sticky` does for nested groups.
 * Returns null when no header is above the viewport yet.
 */
export function stickyHeaderAt<T>(
  rows: ReadonlyArray<GroupedRow<T>>,
  offsets: ReadonlyArray<number>,
  scrollTop: number,
  headerHeight: number,
): { index: number; translateY: number } | null {
  let current = -1;
  let next = -1;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].kind !== 'header') continue;
    if (offsets[i] <= scrollTop) {
      current = i;
    } else {
      next = i;
      break;
    }
  }
  if (current < 0) return null;
  const translateY = next >= 0 ? Math.min(0, offsets[next] - scrollTop - headerHeight) : 0;
  return { index: current, translateY };
}

/** Items of the notes list that always render on first paint (the first screens), before any measuring. */
export const EAGER_ITEMS = 30;

/**
 * Decide whether a variable-height list item renders its content or a spacer of the same height.
 * Items near the viewport (`inView`), the first `EAGER_ITEMS`, and any item that `forced` to stay
 * (holds the open note, is being dragged) always render; everything else becomes a spacer.
 */
export function shouldRenderItem(opts: { index: number; inView: boolean; forced: boolean; eager?: number }): boolean {
  return opts.forced || opts.inView || opts.index < (opts.eager ?? EAGER_ITEMS);
}

/** Spacer height for an item that is not rendered: its last measured height, else the running average, else a card guess. */
export function spacerHeight(measured: number | undefined, average: number | null, fallback = 96): number {
  if (measured !== undefined && measured > 0) return measured;
  return average !== null && average > 0 ? average : fallback;
}

/** Running average of measured item heights (used for items never rendered yet). */
export function nextAverage(prev: { avg: number; n: number }, height: number): { avg: number; n: number } {
  const n = prev.n + 1;
  return { avg: prev.avg + (height - prev.avg) / n, n };
}
