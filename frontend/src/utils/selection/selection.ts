/**
 * Selection logic for the notes and activities lists (checkbox, Shift-click range, Cmd/Ctrl-click, select all in view).
 * Works on item ids, never on DOM state, so it keeps working when a list is windowed or paged: a selected row that is
 * scrolled out of view stays selected. `order` is always the ids of the rows in the order they are shown now.
 */

export interface SelectionState {
  ids: number[];
  /** The row clicked last: the start of the next Shift-click range. */
  anchor: number | null;
}

export const emptySelection: SelectionState = { ids: [], anchor: null };

/** Maximum rows one bulk call takes (the API refuses more). */
export const BULK_MAX = 200;

export const isSelected = (s: SelectionState, id: number): boolean => s.ids.includes(id);

/** Plain click on the checkbox or Cmd/Ctrl-click on the row: flip one row. */
export function toggle(s: SelectionState, id: number): SelectionState {
  return isSelected(s, id)
    ? { ids: s.ids.filter((x) => x !== id), anchor: id }
    : { ids: [...s.ids, id], anchor: id };
}

/** Shift-click: select every row between the anchor and `id` (both included) in the shown order. */
export function selectRange(s: SelectionState, id: number, order: number[]): SelectionState {
  const to = order.indexOf(id);
  const from = s.anchor === null ? -1 : order.indexOf(s.anchor);
  if (to < 0) return s;
  if (from < 0) return toggle(s, id); // anchor scrolled away or filtered out: behave like a plain click
  const [a, b] = from <= to ? [from, to] : [to, from];
  const merged = new Set(s.ids);
  order.slice(a, b + 1).forEach((x) => merged.add(x));
  return { ids: [...merged], anchor: id };
}

/** One click handler for a row: Shift = range, Cmd/Ctrl or plain = toggle. */
export function click(s: SelectionState, id: number, order: number[], mods: { shift?: boolean }): SelectionState {
  return mods.shift ? selectRange(s, id, order) : toggle(s, id);
}

export const allInViewSelected = (s: SelectionState, order: number[]): boolean =>
  order.length > 0 && order.every((id) => s.ids.includes(id));

/** "Select all in view": every shown row; when all are selected already, the shown rows are deselected again. */
export function toggleAllInView(s: SelectionState, order: number[]): SelectionState {
  if (allInViewSelected(s, order)) {
    const shown = new Set(order);
    return { ids: s.ids.filter((id) => !shown.has(id)), anchor: s.anchor };
  }
  const merged = new Set(s.ids);
  order.forEach((id) => merged.add(id));
  return { ids: [...merged], anchor: s.anchor };
}

/** Drop ids that no longer exist (deleted, filtered by another account). Keeps the object when nothing changed. */
export function prune(s: SelectionState, existing: number[]): SelectionState {
  const keep = new Set(existing);
  const ids = s.ids.filter((id) => keep.has(id));
  if (ids.length === s.ids.length) return s;
  return { ids, anchor: s.anchor !== null && keep.has(s.anchor) ? s.anchor : null };
}

/** True when a keyboard shortcut must not fire because the user is typing. */
export function isTypingTarget(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null;
  if (!node || !node.tagName) return false;
  const tag = node.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || node.isContentEditable === true;
}

/** Text for the bar: "3 selected", with a hint when the call limit is passed. */
export function countLabel(count: number): string {
  return count > BULK_MAX ? `${count} selected (max ${BULK_MAX} per action)` : `${count} selected`;
}

/** Summary toast for a bulk answer. */
export function resultMessage(noun: string, verb: string, answer: { ok: number; failed: number }): string {
  const plural = answer.ok === 1 ? noun : `${noun}s`;
  return answer.failed > 0 ? `${verb} ${answer.ok} ${plural}, ${answer.failed} failed.` : `${verb} ${answer.ok} ${plural}.`;
}
