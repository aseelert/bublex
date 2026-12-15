/**
 * Home dashboard: a free grid of cards. Every card has a type, a place and size on a 12-column grid (x, y, w, h in
 * grid units) and its own settings (view, design, tiles, filters). Several cards of one type are allowed, e.g. two
 * activity lists for two accounts. Pure functions (tested); the page stores the result per window ("homeGrid").
 */

export type CardType =
  | 'today' | 'capture' | 'ask' | 'accounts' | 'recent' | 'activities' | 'pipeline' | 'goals'
  | 'overdue' | 'upcoming' | 'recentNotes' | 'opportunities' | 'products' | 'notesChart' | 'trending' | 'kpis';

export type FieldKind = 'select' | 'multi' | 'account' | 'toggle' | 'text' | 'lines';
export interface SettingField {
  key: string;
  label: string;
  kind: FieldKind;
  options?: { value: string; label: string }[];
  /** For text and lines: a hint shown in the empty field. */
  placeholder?: string;
}
export interface CardMeta {
  type: CardType;
  label: string;
  hint: string;
  group: 'Day' | 'Accounts' | 'Activities' | 'Notes' | 'Sales' | 'Analytics' | 'Goals';
  size: { w: number; h: number };
  min: { w: number; h: number };
  defaults: Record<string, unknown>;
  fields: SettingField[];
}

const PERIOD = { key: 'period', label: 'Period', kind: 'select' as const, options: [
  { value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }, { value: '90', label: 'Last 90 days' },
  { value: '365', label: 'Last 12 months' }, { value: 'all', label: 'All time' },
] };
const ACCOUNT = { key: 'account', label: 'Account', kind: 'account' as const };
const LIMIT = { key: 'limit', label: 'Show', kind: 'select' as const, options: [
  { value: 'auto', label: 'Fit the card' }, { value: '5', label: '5 items' }, { value: '10', label: '10 items' }, { value: '20', label: '20 items' },
] };
const VIEW = (opts: [string, string][]) => ({ key: 'view', label: 'View', kind: 'select' as const, options: opts.map(([value, label]) => ({ value, label })) });
const DESIGN = { key: 'design', label: 'Design', kind: 'select' as const, options: [
  { value: 'card', label: 'Card' }, { value: 'tinted', label: 'Tinted' }, { value: 'plain', label: 'Plain (no background)' },
] };

export const CAPTURE_TILES = [
  { value: 'note', label: 'Note' }, { value: 'voice', label: 'Voice' }, { value: 'email', label: 'E-mail' },
  { value: 'ics', label: 'Invitation' }, { value: 'teams', label: 'Transcript' },
];

export const CARDS: CardMeta[] = [
  { type: 'today', label: 'Today', hint: 'Overdue, due this week and quiet accounts', group: 'Day', size: { w: 3, h: 6 }, min: { w: 2, h: 4 },
    defaults: { view: 'numbers', design: 'dark' },
    fields: [VIEW([['numbers', 'Big numbers'], ['list', 'List'], ['tiles', 'Tiles'], ['gauge', 'Gauge: activities on time'], ['bars', 'Bars']]), { ...DESIGN, options: [{ value: 'dark', label: 'Dark' }, ...DESIGN.options] }] },
  { type: 'capture', label: 'Capture', hint: 'New note, voice, e-mail, invitation, transcript', group: 'Day', size: { w: 6, h: 6 }, min: { w: 2, h: 3 },
    defaults: { tiles: CAPTURE_TILES.map((t) => t.value), view: 'tiles', drop: true, design: 'card' },
    fields: [{ key: 'tiles', label: 'Tiles', kind: 'multi', options: CAPTURE_TILES }, VIEW([['tiles', 'Tiles'], ['list', 'List'], ['compact', 'Small buttons'], ['round', 'Round icons only']]),
      { key: 'drop', label: 'Show the drop area', kind: 'toggle' }, DESIGN] },
  { type: 'ask', label: 'Ask', hint: 'Ask the Bubbler about your accounts', group: 'Day', size: { w: 3, h: 6 }, min: { w: 2, h: 3 },
    defaults: { suggestions: true, prompt: '', own: '', view: 'card', design: 'card' },
    fields: [VIEW([['card', 'Card with suggestions'], ['compact', 'One line'], ['chips', 'Suggested questions only']]), { key: 'prompt', label: 'Question already in the box', kind: 'text', placeholder: 'e.g. What is open at Acme Retail?' },
      { key: 'suggestions', label: 'Show suggested questions', kind: 'toggle' },
      { key: 'own', label: 'Your own suggested questions (one per line)', kind: 'lines', placeholder: 'Which accounts went quiet?\nWhat did we promise this week?' }, DESIGN] },
  { type: 'accounts', label: 'Accounts', hint: 'Your accounts as bubbles or a list: size, health, overdue', group: 'Accounts', size: { w: 8, h: 9 }, min: { w: 3, h: 4 },
    defaults: { view: 'bubbles', health: 'all', design: 'card' },
    fields: [VIEW([['bubbles', 'Bubbles'], ['list', 'List'], ['grid', 'Grid'], ['bars', 'Bars: notes per account'], ['donut', 'Donut by health'], ['tiles', 'Tiles by health']]), { key: 'health', label: 'Health', kind: 'select', options: [
      { value: 'all', label: 'All' }, { value: 'risk', label: 'At risk' }, { value: 'watch', label: 'Watch' }, { value: 'good', label: 'Good' }, { value: 'snoozed', label: 'Snoozed' }] }, DESIGN] },
  { type: 'recent', label: 'Recently active', hint: 'Accounts with the newest notes', group: 'Accounts', size: { w: 4, h: 9 }, min: { w: 2, h: 3 },
    defaults: { limit: 'auto', view: 'list', design: 'card' }, fields: [LIMIT, VIEW([['list', 'List'], ['grid', 'Grid'], ['tiles', 'Tiles'], ['bars', 'Bars: notes per account']]), DESIGN] },
  { type: 'activities', label: 'Activities board', hint: 'Open, in progress and done; drag to change the status', group: 'Activities', size: { w: 8, h: 8 }, min: { w: 3, h: 4 },
    defaults: { account: '', view: 'board', design: 'card' }, fields: [ACCOUNT, VIEW([['board', 'Board'], ['list', 'List'], ['grouped', 'Grouped by account'], ['bars', 'Bars by status'], ['donut', 'Donut by status'], ['tiles', 'Tiles by status'], ['accounts', 'Bars per account']]), DESIGN] },
  { type: 'overdue', label: 'Overdue activities', hint: 'What is late, oldest first', group: 'Activities', size: { w: 4, h: 6 }, min: { w: 2, h: 3 },
    defaults: { account: '', limit: 'auto', view: 'list', design: 'card' }, fields: [ACCOUNT, LIMIT, VIEW([['list', 'List'], ['grouped', 'Grouped by account'], ['bars', 'Bars per account'], ['donut', 'Donut by account'], ['tiles', 'Tiles by how late'], ['timeline', 'Timeline (day strip)']]), DESIGN] },
  { type: 'upcoming', label: 'Due soon', hint: 'Activities due in the next days', group: 'Activities', size: { w: 4, h: 6 }, min: { w: 2, h: 3 },
    defaults: { account: '', days: '7', limit: 'auto', view: 'list', design: 'card' },
    fields: [ACCOUNT, { key: 'days', label: 'Due within', kind: 'select', options: [{ value: '7', label: '7 days' }, { value: '14', label: '14 days' }, { value: '30', label: '30 days' }] }, LIMIT,
      VIEW([['list', 'List'], ['grouped', 'Grouped by account'], ['bars', 'Bars per account'], ['donut', 'Donut by account'], ['tiles', 'Tiles by due date'], ['timeline', 'Timeline (day strip)']]), DESIGN] },
  { type: 'recentNotes', label: 'Recent notes', hint: 'The newest notes, filtered by account and meeting type', group: 'Notes', size: { w: 4, h: 7 }, min: { w: 2, h: 3 },
    defaults: { account: '', meeting: 'all', limit: 'auto', view: 'list', design: 'card' },
    fields: [ACCOUNT, { key: 'meeting', label: 'Meeting type', kind: 'select', options: [
      { value: 'all', label: 'All' }, { value: 'onsite', label: 'On-site' }, { value: 'customer', label: 'Customer call' },
      { value: 'partner', label: 'Partner' }, { value: 'internal', label: 'Internal' }] }, LIMIT,
      VIEW([['list', 'List'], ['grouped', 'Grouped by account'], ['donut', 'Donut by account'], ['bars', 'Bars per account'], ['columns', 'Columns per week'], ['tiles', 'Tiles by meeting type']]), DESIGN] },
  { type: 'pipeline', label: 'Pipeline', hint: 'Open opportunities by stage and the hottest ones', group: 'Sales', size: { w: 4, h: 8 }, min: { w: 2, h: 4 },
    defaults: { view: 'summary', count: 'auto', target: '', hot: true, design: 'card' },
    fields: [VIEW([['summary', 'Summary with the hottest'], ['gauge', 'Gauge: against target or checked'], ['funnel', 'Funnel by stage'], ['bars', 'Bars: amount per stage'],
        ['donut', 'Donut by stage'], ['top', 'Top list: biggest opportunities'], ['tiles', 'Tiles per stage']]),
      { key: 'count', label: 'Opportunities shown', kind: 'select', options: [
        { value: 'auto', label: 'Fit the card' }, { value: '3', label: '3 opportunities' }, { value: '5', label: '5 opportunities' }, { value: '10', label: '10 opportunities' },
        { value: '20', label: '20 opportunities' }, { value: 'all', label: 'All open opportunities' }] },
      { key: 'target', label: 'Target amount for the gauge (optional)', kind: 'text', placeholder: 'e.g. 500000' },
      { key: 'hot', label: 'Show the hottest (summary)', kind: 'toggle' }, DESIGN] },
  { type: 'opportunities', label: 'Opportunities', hint: 'Open opportunities as a list, by amount or by last check', group: 'Sales', size: { w: 4, h: 7 }, min: { w: 2, h: 3 },
    defaults: { account: '', sort: 'amount', limit: 'auto', view: 'list', design: 'card' },
    fields: [ACCOUNT, VIEW([['list', 'List'], ['grouped', 'Grouped by stage'], ['donut', 'Donut by stage'], ['bars', 'Amount per stage'], ['funnel', 'Funnel by stage'], ['tiles', 'Tiles per stage'], ['gauge', 'Gauge: checked lately']]),
      { key: 'sort', label: 'Sort by', kind: 'select', options: [{ value: 'amount', label: 'Amount' }, { value: 'stale', label: 'Not checked longest' }, { value: 'stage', label: 'Stage' }] }, LIMIT, DESIGN] },
  { type: 'products', label: 'Products', hint: 'Which products your notes mention most', group: 'Analytics', size: { w: 4, h: 7 }, min: { w: 2, h: 3 },
    defaults: { period: '90', limit: 'auto', view: 'bars', competitors: true, design: 'card' },
    fields: [PERIOD, LIMIT, VIEW([['bars', 'Bars'], ['donut', 'Donut'], ['list', 'List'], ['tiles', 'Tiles'], ['columns', 'Columns']]), { key: 'competitors', label: 'Include competitors', kind: 'toggle' }, DESIGN] },
  { type: 'notesChart', label: 'Notes and activities per week', hint: 'A small chart of the last weeks', group: 'Analytics', size: { w: 6, h: 6 }, min: { w: 3, h: 4 },
    defaults: { weeks: '12', series: ['notes', 'created', 'completed'], chart: 'area', design: 'card' },
    fields: [{ key: 'chart', label: 'Chart', kind: 'select', options: [{ value: 'area', label: 'Smooth lines with area' }, { value: 'line', label: 'Lines' }, { value: 'bars', label: 'Bars' },
      { value: 'stacked', label: 'Stacked columns' }, { value: 'tiles', label: 'Tiles with totals' }] },
      { key: 'weeks', label: 'Weeks', kind: 'select', options: [{ value: '8', label: '8 weeks' }, { value: '12', label: '12 weeks' }, { value: '26', label: '26 weeks' }] },
      { key: 'series', label: 'Show', kind: 'multi', options: [{ value: 'notes', label: 'Notes' }, { value: 'created', label: 'Activities created' }, { value: 'completed', label: 'Activities done' }] }, DESIGN] },
  { type: 'trending', label: 'Trending', hint: 'Accounts, products or tags that moved most', group: 'Analytics', size: { w: 4, h: 7 }, min: { w: 2, h: 3 },
    defaults: { what: 'accounts', period: '30', view: 'trend', design: 'card' },
    fields: [VIEW([['trend', 'Trend list with curves'], ['bars', 'Bars'], ['tiles', 'Tiles with curves'], ['list', 'List'], ['donut', 'Donut']]), { key: 'what', label: 'What', kind: 'select', options: [{ value: 'accounts', label: 'Accounts' }, { value: 'products', label: 'Products' }, { value: 'tags', label: 'Tags' }] },
      { ...PERIOD, options: PERIOD.options.filter((o) => ['7', '30', '90'].includes(o.value)) }, DESIGN] },
  { type: 'kpis', label: 'Key numbers', hint: 'A row of numbers you choose', group: 'Analytics', size: { w: 12, h: 3 }, min: { w: 2, h: 2 },
    defaults: { metrics: ['notesWeek', 'open', 'overdue', 'pipeline'], view: 'row', gauge: 'notesWeek', target: '', design: 'card' },
    fields: [{ key: 'metrics', label: 'Numbers', kind: 'multi', options: [
      { value: 'notesWeek', label: 'Notes this week' }, { value: 'open', label: 'Open activities' }, { value: 'overdue', label: 'Overdue' },
      { value: 'dueWeek', label: 'Due this week' }, { value: 'pipeline', label: 'Open pipeline' }, { value: 'accounts', label: 'Accounts' }] },
      VIEW([['row', 'Numbers in a row'], ['tiles', 'Tiles'], ['list', 'Compact list'], ['bars', 'Bars'], ['gauge', 'Gauge against a target']]),
      { key: 'gauge', label: 'Gauge shows', kind: 'select', options: [{ value: 'notesWeek', label: 'Notes this week' }, { value: 'open', label: 'Open activities' }, { value: 'overdue', label: 'Overdue' },
        { value: 'dueWeek', label: 'Due this week' }, { value: 'accounts', label: 'Accounts' }] },
      { key: 'target', label: 'Gauge target (a number; empty = automatic scale)', kind: 'text', placeholder: 'e.g. 10' }, DESIGN] },
  { type: 'goals', label: 'Goals', hint: "This year's goals and what waits for review", group: 'Goals', size: { w: 4, h: 7 }, min: { w: 2, h: 3 },
    defaults: { view: 'list', design: 'card' },
    fields: [VIEW([['list', 'List'], ['gauge', 'Gauge: goals reached'], ['donut', 'Donut by status'], ['tiles', 'Tiles'], ['bars', 'Bars per goal']]), DESIGN] },
];

export const metaOf = (type: CardType): CardMeta => CARDS.find((c) => c.type === type)!;

export interface Card {
  i: string;
  type: CardType;
  x: number; y: number; w: number; h: number;
  settings: Record<string, unknown>;
}
/** `free`: cards stay where you drop them (gaps allowed); otherwise the grid packs them upwards. */
export interface Dashboard { version: 2; cards: Card[]; free?: boolean; /** set once old item counts were turned into "Fit the card" */ fit?: boolean }

export const COLS = 12;

/** The standard board (the cards Home had before it could be edited). */
export function defaultDashboard(): Dashboard {
  const place: [CardType, number, number, number, number][] = [
    ['today', 0, 0, 3, 6], ['capture', 3, 0, 6, 6], ['ask', 9, 0, 3, 6],
    ['accounts', 0, 6, 8, 9], ['recent', 8, 6, 4, 9],
    ['activities', 0, 15, 8, 8], ['pipeline', 8, 15, 4, 8],
  ];
  return { version: 2, cards: place.map(([type, x, y, w, h]) => ({ i: type, type, x, y, w, h, settings: { ...metaOf(type).defaults } })) };
}

const TYPES = new Set<string>(CARDS.map((c) => c.type));
const int = (v: unknown, lo: number, hi: number, fallback: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.max(lo, Math.min(hi, n));
};

/**
 * A saved board made safe. Also reads the older list form (v1: [{id, size, hidden}]) and lays it out in rows,
 * so nobody loses the order and widths they picked before.
 */
export function normalizeDashboard(saved: unknown): Dashboard {
  if (Array.isArray(saved)) return fromV1(saved);
  const raw = saved as { version?: unknown; cards?: unknown; free?: unknown; fit?: unknown } | null;
  if (!raw || !Array.isArray(raw.cards)) return defaultDashboard();
  const seen = new Set<string>();
  const cards: Card[] = [];
  for (const c of raw.cards as Array<Record<string, unknown>>) {
    if (!c || typeof c.type !== 'string' || !TYPES.has(c.type)) continue;
    const meta = metaOf(c.type as CardType);
    let i = typeof c.i === 'string' && c.i ? c.i : `${c.type}-${cards.length}`;
    while (seen.has(i)) i = `${i}-x`;
    seen.add(i);
    const w = int(c.w, meta.min.w, COLS, meta.size.w);
    cards.push({
      i, type: meta.type,
      x: int(c.x, 0, COLS - w, 0), y: int(c.y, 0, 10_000, 0), w, h: int(c.h, meta.min.h, 60, meta.size.h),
      settings: fitLimit({ ...meta.defaults, ...((c.settings && typeof c.settings === 'object') ? c.settings as Record<string, unknown> : {}) }, raw.fit !== true),
    });
  }
  return raw.free === true ? { version: 2, cards, free: true, fit: true } : { version: 2, cards, fit: true };
}

/** Boards saved before "Fit the card" existed: the old default counts (5 / 10) become "auto" once. */
function fitLimit(settings: Record<string, unknown>, migrate: boolean): Record<string, unknown> {
  if (migrate && (settings.limit === '5' || settings.limit === '10')) return { ...settings, limit: 'auto' };
  return settings;
}

const V1_COLS: Record<string, number> = { compact: 3, small: 4, medium: 6, wide: 8, full: 12 };
function fromV1(list: unknown[]): Dashboard {
  const cards: Card[] = [];
  let x = 0; let y = 0; let rowH = 0;
  for (const raw of list as Array<{ id?: string; size?: string; hidden?: boolean }>) {
    if (!raw || !raw.id || raw.hidden || !TYPES.has(raw.id)) continue;
    const meta = metaOf(raw.id as CardType);
    const w = V1_COLS[raw.size ?? ''] ?? meta.size.w;
    if (x + w > COLS) { x = 0; y += rowH; rowH = 0; }
    cards.push({ i: meta.type, type: meta.type, x, y, w, h: meta.size.h, settings: { ...meta.defaults } });
    x += w; rowH = Math.max(rowH, meta.size.h);
  }
  return cards.length ? { version: 2, cards } : defaultDashboard();
}

/** The first free place (top to bottom, left to right) where a w x h card fits without covering another. */
export function freeSpot(cards: Card[], w: number, h: number): { x: number; y: number } {
  const bottom = cards.reduce((m, c) => Math.max(m, c.y + c.h), 0);
  const free = (x: number, y: number) => cards.every((c) => x + w <= c.x || c.x + c.w <= x || y + h <= c.y || c.y + c.h <= y);
  for (let y = 0; y <= bottom; y += 1) for (let x = 0; x + w <= COLS; x += 1) if (free(x, y)) return { x, y };
  return { x: 0, y: bottom };
}

/** A new card of `type`, in the first free place that fits it. */
export function addCard(d: Dashboard, type: CardType): Dashboard {
  const meta = metaOf(type);
  const spot = freeSpot(d.cards, meta.size.w, meta.size.h);
  let n = 1;
  while (d.cards.some((c) => c.i === `${type}-${n}`) || (n === 1 && d.cards.some((c) => c.i === type))) n += 1;
  const i = d.cards.some((c) => c.i === type) ? `${type}-${n}` : type;
  return { ...d, cards: [...d.cards, { i, type, x: spot.x, y: spot.y, w: meta.size.w, h: meta.size.h, settings: { ...meta.defaults } }] };
}

export function removeCard(d: Dashboard, i: string): Dashboard {
  return { ...d, cards: d.cards.filter((c) => c.i !== i) };
}

export function duplicateCard(d: Dashboard, i: string): Dashboard {
  const src = d.cards.find((c) => c.i === i);
  if (!src) return d;
  const added = addCard(d, src.type);
  const copy = added.cards[added.cards.length - 1];
  copy.settings = { ...src.settings };
  const spot = freeSpot(added.cards.slice(0, -1), src.w, src.h);
  Object.assign(copy, { w: src.w, h: src.h, x: spot.x, y: spot.y });
  return added;
}

export function setSettings(d: Dashboard, i: string, change: Record<string, unknown>): Dashboard {
  return { ...d, cards: d.cards.map((c) => (c.i === i ? { ...c, settings: { ...c.settings, ...change } } : c)) };
}

/** Positions from the grid (after a drag or resize) written back into the cards. */
export function applyPositions(d: Dashboard, layout: Array<{ i: string; x: number; y: number; w: number; h: number }>): Dashboard {
  const byId = new Map(layout.map((l) => [l.i, l]));
  return { ...d, cards: d.cards.map((c) => { const l = byId.get(c.i); return l ? { ...c, x: l.x, y: l.y, w: l.w, h: l.h } : c; }) };
}

/** A short line under the card title that says which filters are on (so a filtered card is never mistaken). */
export function filterSummary(card: Card, accountName: (id: number) => string): string {
  const s = card.settings;
  const parts: string[] = [];
  const acc = typeof s.account === 'string' && s.account ? Number(s.account) : null;
  if (acc) parts.push(accountName(acc));
  const meta = metaOf(card.type);
  for (const key of ['period', 'meeting', 'days', 'health', 'what']) {
    const f = meta.fields.find((x) => x.key === key);
    const v = s[key];
    if (!f || v === undefined || v === meta.defaults[key]) continue;
    const label = f.options?.find((o) => o.value === v)?.label;
    if (label) parts.push(label);
  }
  return parts.join(' · ');
}

// ---- Edit dashboard helpers: sizes, accents, templates, undo, gallery search ----

export const SIZE_PRESETS: { id: string; label: string; w: number; h: number }[] = [
  { id: 'small', label: 'Small', w: 3, h: 6 },
  { id: 'medium', label: 'Medium', w: 4, h: 8 },
  { id: 'wide', label: 'Wide', w: 8, h: 8 },
  { id: 'full', label: 'Full', w: 12, h: 8 },
  { id: 'tall', label: 'Tall', w: 4, h: 12 },
];

/** The accent colours a card can get (stored as the id in settings.accent; empty = none). */
export const ACCENTS: { id: string; label: string; color: string }[] = [
  { id: 'indigo', label: 'Indigo', color: '#6D5DF6' },
  { id: 'sky', label: 'Sky', color: '#2B9BD8' },
  { id: 'green', label: 'Green', color: '#22A06B' },
  { id: 'amber', label: 'Amber', color: '#F59E0B' },
  { id: 'rose', label: 'Rose', color: '#E5536B' },
  { id: 'slate', label: 'Slate', color: '#64748B' },
];
export const accentColor = (card: Card): string | null => ACCENTS.find((a) => a.id === card.settings.accent)?.color ?? null;

/** Cards pushed down until none covers another (used when the grid does not pack by itself). */
export function resolveOverlaps(cards: Card[]): Card[] {
  const placed: Card[] = [];
  const out = new Map<string, Card>();
  const hit = (a: Card, b: Card) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const c of [...cards].sort((a, b) => a.y - b.y || a.x - b.x)) {
    let next = c;
    for (let guard = 0; guard < 200; guard += 1) {
      const blocker = placed.find((p) => hit(p, next));
      if (!blocker) break;
      next = { ...next, y: blocker.y + blocker.h };
    }
    placed.push(next);
    out.set(c.i, next);
  }
  return cards.map((c) => out.get(c.i)!);
}

/** A card set to w x h (never below its minimum, never past the right edge). */
export function setSize(d: Dashboard, i: string, w: number, h: number): Dashboard {
  const cards = d.cards.map((c) => {
    if (c.i !== i) return c;
    const m = metaOf(c.type);
    const nw = Math.max(m.min.w, Math.min(COLS, Math.round(w)));
    const nh = Math.max(m.min.h, Math.min(60, Math.round(h)));
    return { ...c, w: nw, h: nh, x: Math.min(c.x, COLS - nw) };
  });
  return { ...d, cards: d.free ? resolveOverlaps(cards) : cards };
}

/** One card back to the settings it had when it was added. */
export function resetCard(d: Dashboard, i: string): Dashboard {
  return { ...d, cards: d.cards.map((c) => (c.i === i ? { ...c, settings: { ...metaOf(c.type).defaults } } : c)) };
}

/** Puts a removed card back (Undo): at its old index, in its old place when that is free, else in the first free place. */
export function restoreCard(d: Dashboard, card: Card, index: number): Dashboard {
  if (d.cards.some((c) => c.i === card.i)) return d;
  const free = d.cards.every((c) => card.x + card.w <= c.x || c.x + c.w <= card.x || card.y + card.h <= c.y || c.y + c.h <= card.y);
  const spot = free ? { x: card.x, y: card.y } : freeSpot(d.cards, card.w, card.h);
  const cards = [...d.cards];
  cards.splice(Math.max(0, Math.min(index, cards.length)), 0, { ...card, ...spot });
  return { ...d, cards };
}

export function setFree(d: Dashboard, free: boolean): Dashboard {
  const { free: _old, ...rest } = d;
  return free ? { ...rest, free: true } : rest;
}

export interface DashboardTemplate { id: string; label: string; hint: string; cards: [CardType, number, number, number, number][] }
export const TEMPLATES: DashboardTemplate[] = [
  { id: 'standard', label: 'Standard', hint: 'The cards Home starts with', cards: [] },
  { id: 'daily', label: 'Daily focus', hint: 'Today, what is late, what is due, your notes',
    cards: [['today', 0, 0, 3, 6], ['capture', 3, 0, 6, 6], ['ask', 9, 0, 3, 6], ['overdue', 0, 6, 4, 7], ['upcoming', 4, 6, 4, 7], ['recentNotes', 8, 6, 4, 7], ['activities', 0, 13, 8, 8], ['goals', 8, 13, 4, 8]] },
  { id: 'sales', label: 'Sales', hint: 'Numbers, pipeline, opportunities and accounts',
    cards: [['kpis', 0, 0, 12, 3], ['pipeline', 0, 3, 4, 8], ['opportunities', 4, 3, 4, 8], ['accounts', 8, 3, 4, 8], ['trending', 0, 11, 4, 7], ['notesChart', 4, 11, 8, 7]] },
  { id: 'analytics', label: 'Analytics', hint: 'Charts and trends first',
    cards: [['kpis', 0, 0, 12, 3], ['notesChart', 0, 3, 8, 7], ['trending', 8, 3, 4, 7], ['products', 0, 10, 4, 7], ['recentNotes', 4, 10, 4, 7], ['pipeline', 8, 10, 4, 7]] },
  { id: 'minimal', label: 'Minimal', hint: 'Today, capture and the activities board',
    cards: [['today', 0, 0, 4, 6], ['capture', 4, 0, 8, 6], ['activities', 0, 6, 12, 8]] },
];

/** A whole new board from a template; the free/packed choice is kept. */
export function applyTemplate(d: Dashboard, id: string): Dashboard {
  const t = TEMPLATES.find((x) => x.id === id);
  if (!t) return d;
  const base = t.cards.length
    ? { version: 2 as const, cards: t.cards.map(([type, x, y, w, h]) => ({ i: type, type, x, y, w, h, settings: { ...metaOf(type).defaults } })) }
    : defaultDashboard();
  return setFree(base, d.free === true);
}

export const cardGroups = (): CardMeta['group'][] => [...new Set(CARDS.map((c) => c.group))];

/** Gallery search: by words in the name, hint or group, optionally inside one group. */
export function filterCards(query: string, group: string | null): CardMeta[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return CARDS.filter((c) => {
    if (group && c.group !== group) return false;
    const hay = `${c.label} ${c.hint} ${c.group}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}
