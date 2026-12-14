/** Dock (left navigation): the user's own order and hidden items, saved per window as "dockLayout". Pure, tested. */
export interface DockLayout { order: string[]; hidden: string[] }

export const EMPTY_DOCK: DockLayout = { order: [], hidden: [] };
/** Always shown, so the app can always be reached. */
export const FIXED = new Set(['/home']);

export function normalizeDock(saved: unknown): DockLayout {
  const v = (saved ?? {}) as { order?: unknown; hidden?: unknown };
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((i): i is string => typeof i === 'string') : []);
  return { order: [...new Set(list(v.order))], hidden: [...new Set(list(v.hidden))].filter((k) => !FIXED.has(k)) };
}

/** Items in the saved order (items the user never moved keep their place after the moved ones' neighbours). */
export function orderDock<T extends { to: string }>(items: T[], layout: DockLayout): T[] {
  const rank = new Map(layout.order.map((k, i) => [k, i]));
  return items
    .map((item, i) => ({ item, key: rank.has(item.to) ? rank.get(item.to)! : layout.order.length + i }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.item);
}

export function visibleDock<T extends { to: string }>(items: T[], layout: DockLayout): T[] {
  return orderDock(items, layout).filter((i) => FIXED.has(i.to) || !layout.hidden.includes(i.to));
}

export function stepDock(keys: string[], layout: DockLayout, key: string, step: -1 | 1): DockLayout {
  const order = [...keys];
  const at = order.indexOf(key);
  const to = at + step;
  if (at < 0 || to < 0 || to >= order.length) return layout;
  [order[at], order[to]] = [order[to], order[at]];
  return { ...layout, order };
}

export function toggleDock(layout: DockLayout, key: string): DockLayout {
  if (FIXED.has(key)) return layout;
  const hidden = layout.hidden.includes(key) ? layout.hidden.filter((k) => k !== key) : [...layout.hidden, key];
  return { ...layout, hidden };
}
