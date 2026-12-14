/**
 * Home "Edit dashboard": which cards show, in which order and how wide. Pure functions (tested); the page stores the
 * result per browser window under the storage key "homeLayout".
 */
export const WIDGETS = [
  { id: 'today', label: 'Today', hint: 'Overdue, due this week and quiet accounts' },
  { id: 'capture', label: 'Capture', hint: 'New note, voice, e-mail, invitation, transcript' },
  { id: 'ask', label: 'Ask', hint: 'Ask the Bubbler about your accounts' },
  { id: 'accounts', label: 'Accounts', hint: 'Your accounts as bubbles: size, health, overdue' },
  { id: 'recent', label: 'Recently active', hint: 'Accounts with the newest notes' },
  { id: 'activities', label: 'Activities', hint: 'Open activities by due date' },
  { id: 'pipeline', label: 'Pipeline', hint: 'Open opportunities by stage and the hottest ones' },
  { id: 'goals', label: 'Goals', hint: "This year's goals and what is waiting for review" },
] as const;

export type WidgetId = (typeof WIDGETS)[number]['id'];
/** Width on the 12-column board: compact 3, small 4, medium 6, wide 8, full 12. */
export type WidgetSize = 'compact' | 'small' | 'medium' | 'wide' | 'full';
export const SIZES: { id: WidgetSize; label: string; cols: number }[] = [
  { id: 'compact', label: 'Compact', cols: 3 },
  { id: 'small', label: 'Small', cols: 4 },
  { id: 'medium', label: 'Half', cols: 6 },
  { id: 'wide', label: 'Wide', cols: 8 },
  { id: 'full', label: 'Full width', cols: 12 },
];

export interface WidgetPlace { id: WidgetId; size: WidgetSize; hidden?: boolean }
export type HomeLayout = WidgetPlace[];

/** The board as it was before it could be edited (Goals new and off by default, so nothing changes unasked). */
export const DEFAULT_LAYOUT: HomeLayout = [
  { id: 'today', size: 'compact' },
  { id: 'capture', size: 'medium' },
  { id: 'ask', size: 'compact' },
  { id: 'accounts', size: 'wide' },
  { id: 'recent', size: 'small' },
  { id: 'activities', size: 'wide' },
  { id: 'pipeline', size: 'small' },
  { id: 'goals', size: 'small', hidden: true },
];

const KNOWN = new Set<string>(WIDGETS.map((w) => w.id));
const SIZE_IDS = new Set<string>(SIZES.map((s) => s.id));

/** A saved layout made safe: unknown cards dropped, duplicates removed, bad sizes reset, new cards added hidden at the end. */
export function normalizeLayout(saved: unknown): HomeLayout {
  if (!Array.isArray(saved)) return DEFAULT_LAYOUT.map((w) => ({ ...w }));
  const out: HomeLayout = [];
  const seen = new Set<string>();
  for (const raw of saved) {
    const id = (raw as { id?: unknown })?.id;
    if (typeof id !== 'string' || !KNOWN.has(id) || seen.has(id)) continue;
    seen.add(id);
    const def = DEFAULT_LAYOUT.find((w) => w.id === id)!;
    const size = (raw as { size?: unknown }).size;
    out.push({ id: id as WidgetId, size: typeof size === 'string' && SIZE_IDS.has(size) ? (size as WidgetSize) : def.size, hidden: Boolean((raw as { hidden?: unknown }).hidden) });
  }
  for (const def of DEFAULT_LAYOUT) if (!seen.has(def.id)) out.push({ ...def, hidden: true });
  return out;
}

export function moveWidget(layout: HomeLayout, id: WidgetId, toIndex: number): HomeLayout {
  const from = layout.findIndex((w) => w.id === id);
  if (from < 0) return layout;
  const next = [...layout];
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(toIndex, next.length)), 0, item);
  return next;
}

/** One step up or down among the visible cards (keyboard and the arrow buttons). */
export function stepWidget(layout: HomeLayout, id: WidgetId, step: -1 | 1): HomeLayout {
  const visible = layout.filter((w) => !w.hidden);
  const at = visible.findIndex((w) => w.id === id);
  const target = visible[at + step];
  if (at < 0 || !target) return layout;
  return moveWidget(layout, id, layout.findIndex((w) => w.id === target.id));
}

export function setWidget(layout: HomeLayout, id: WidgetId, change: Partial<Omit<WidgetPlace, 'id'>>): HomeLayout {
  return layout.map((w) => (w.id === id ? { ...w, ...change } : w));
}

export function sizeClass(size: WidgetSize): string {
  return `b${SIZES.find((s) => s.id === size)?.cols ?? 4}`;
}
