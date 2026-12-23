/**
 * Versioned browser storage: the one place that touches `localStorage`.
 *
 * Why: a saved view preference from an older version (for example the notes order "custom") can hide a
 * new feature in one window (browser or Mac app) while another window shows it, because every window
 * keeps its own storage. Here every key is registered with a `version` and an optional `migrate`
 * step, so an old value is converted once, on the first load of a newer version, instead of being read
 * as it is.
 *
 * - Values stay under their old key names and in their old format (strings or JSON), so nothing is lost.
 * - Versions live in one meta key (`bublex.storageVersions`). A key without a recorded version counts as
 *   version 1 (or the version its legacy marker says, see `legacyVersion`).
 * - Reads never throw: broken JSON, blocked storage (Safari / WKWebView private mode) and a full disk
 *   fall back to the default or to an in-memory copy for this session.
 * - `subscribe` follows changes made in other tabs (`storage` event).
 * - `resetStaleView()` clears the per-device view preferences ("Reset view" for support).
 *
 * To change what a key holds: raise `version`, add `migrate(old, from, ctx)` and a test. Add new keys to
 * REGISTRY; application code does not call `localStorage` directly (a unit test checks it).
 */

export interface MigrateContext {
  read(key: string): string | null;
  write(key: string, value: string | null): void;
}

export type Migrate = (old: string, from: number, ctx: MigrateContext) => string | null;

interface KeyDef {
  /** Current version of the stored format. Start at 1. */
  version: number;
  /** Per-device view preference (order, collapsed, filters): cleared by resetStaleView(). */
  view?: boolean;
  /** The registered name is a prefix; the full key is prefix + suffix (for example per account). */
  prefix?: boolean;
  /** Older versions had their own marker; returns the version it implies (null = none). */
  legacyVersion?: (ctx: MigrateContext) => number | null;
  /** Marker keys removed once the key is at its version. */
  legacyKeys?: string[];
  /** Convert a value stored by an older version. Return null to drop it. */
  migrate?: Migrate;
}

const v1: KeyDef = { version: 1 };
const view: KeyDef = { version: 1, view: true };

/** Person filters: old saves hold `techsalesId` or `personId`; from v2 they all carry `personIds`. */
const migratePersonFilter: Migrate = (old) => {
  try {
    const parsed = JSON.parse(old);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return old;
    if (Array.isArray(parsed.personIds)) return old;
    const ids: number[] = [];
    for (const v of [parsed.personId, parsed.techsalesId]) {
      if (typeof v === 'number' && Number.isInteger(v) && !ids.includes(v)) ids.push(v);
    }
    return JSON.stringify({ ...parsed, personIds: ids });
  } catch {
    return old;
  }
};

export const REGISTRY = {
  // Notes list
  notesSortOrder: {
    version: 2,
    view: true,
    // v1 had a separate marker key: "2" meant the user chose after "created" became the default.
    legacyVersion: (ctx) => (ctx.read('notesSortMigrated') === '2' ? 2 : null),
    legacyKeys: ['notesSortMigrated'],
    // "Created" is the stable default: an older "custom" or "updated" becomes "created" once.
    migrate: (old, from) => (from < 2 ? 'created' : old),
  } as KeyDef,
  notesDateCollapsed: view,
  notesStacksOpen: view,
  // Search: the wiki pages above the notes are folded ('1') or open
  searchWikiFolded: view,
  // Wiki page: the list by title or by last change
  'bublex.wiki.sort': view,
  // Goals page: which goals are opened
  goalsOpen: view,
  goalReviewStrictness: view,
  homeLayout: view,
  homeGrid: view,
  // Home account cloud: bubbles moved by hand, {account id: [x as a share of the width, y in px]}
  homeBubblePos: view,
  dockLayout: view,
  noteInsightsRail: view,
  'bublex.dependencyViewer.view': view,
  // Layout and appearance
  'app-layout': {
    version: 3,
    view: true,
    // Bubble is the only layout. v1/v2 stored the chosen layout ('insights', 'bubble', or the even older
    // 'bento'); the appearance of the layout the user worked in moves to Bubble once, then the key is dropped.
    migrate: (old, _from, ctx) => {
      if (old === 'insights' || old === 'bento') {
        const oldMode = ctx.read(`app-mode-${old}`);
        // Insights was the active layout, so its look wins; a Bento look only fills an empty Bubble setting.
        if (oldMode && (old === 'insights' || !ctx.read('app-mode-bubble'))) ctx.write('app-mode-bubble', oldMode);
      }
      ['app-mode-insights', 'app-mode-bento', 'app-chrome-insights', 'app-chrome-bubble'].forEach((k) => ctx.write(k, null));
      return null;
    },
  } as KeyDef,
  'app-mode-': { version: 1, view: true, prefix: true } as KeyDef,
  bentoSideCollapsed: view,
  bxAccountPanelSection: view,
  bentoClosedTiles: view,
  // Context tiles next to a note the user hid (JSON list of tile keys, utils/notes/noteTiles.ts)
  bentoHiddenTiles: view,
  sidebarCollapsed: view,
  accountSort: view,
  // Filters
  accountFilters: { version: 2, view: true, migrate: migratePersonFilter } as KeyDef,
  globalFilters: { version: 2, view: true, migrate: migratePersonFilter } as KeyDef,
  managerReportFilters: view,
  activityFilters: view,
  activityCalendarView: view,
  'bublex.dock.labels': view,
  'bublex.insightsRailWidth.v1': view,
  hidePersonalAccounts: view,
  bxWeekReviewOpen: view,
  bxFilesView: view,
  // Settings: folded and opened groups of the long lists (one key per list, JSON group → open)
  'bublex.settingsFold.': { version: 1, view: true, prefix: true } as KeyDef,
  'pipeline-view': view,
  linkedinContactsRail: view,
  linkedinOutreachPrefs: view,
  linkedinLandingSort: view,
  'bublex.linkedin.landingPerson': view,
  'bublex.linkedin.landingShow': view,
  'bubbler-nudges': view,
  // Assistant
  'bublex.agent.open': view,
  'bublex.agent.size': view,
  'bublex.agent.account.size': view,
  // Width/height set by dragging the panel edge, JSON {w, h} in px (utils/agent/panelSize.ts)
  'bublex.agent.panelSize': view,
  'bublex.agent.account.panelSize': view,
  'bublex.agent.provider': v1,
  'bublex.agent.voiceLang': v1,
  'bublex.agent.fabBottom': view,
  'bublex.agent.history': { version: 1, prefix: true } as KeyDef,
  // Data kept on this device (not view state)
  bxAccountVisits: v1,
  'bublex.paletteRecent': v1,
  'bublex.onboarding': v1,
  'bublex.visited': v1,
  bxCleanupIgnored: v1,
  bxPipelineReviewSummary: v1,
  linkedinLastContact: v1,
  'bublex.starter.dismissed': v1,
  // Update now: job id of the last update result this browser has shown (shown once)
  'bublex.update.seen': v1,
  'bublex.noteDraft.': { version: 1, prefix: true } as KeyDef,
  // Related-note suggestions the user dismissed (JSON list of note ids, one key per note)
  'bublex.relatedDismissed.': { version: 1, prefix: true } as KeyDef,
  // Old browser-only filter presets, imported once (see hooks/useSavedViews.ts)
  'filter-presets-notes': v1,
  'filter-presets-action-items': v1,
  savedViewsImported: v1,
} satisfies Record<string, KeyDef>;

export type StorageKey = keyof typeof REGISTRY;

export const VERSIONS_KEY = 'bublex.storageVersions';

const DEFS = REGISTRY as Record<string, KeyDef>;

// ---- low level: never throws ------------------------------------------------------------------

/** Values that could not be written (quota, private mode) live here for this session. */
const memory = new Map<string, string>();
/** Keys removed while storage was unavailable: they must not come back from storage. */
const removedInMemory = new Set<string>();
const warned = new Set<string>();

function backing(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // even touching it can throw when site data is blocked
  }
}

function rawGet(key: string): string | null {
  if (memory.has(key)) return memory.get(key)!;
  if (removedInMemory.has(key)) return null;
  try {
    return backing()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function rawSet(key: string, value: string): void {
  removedInMemory.delete(key);
  try {
    const s = backing();
    if (!s) throw new Error('no storage');
    s.setItem(key, value);
    memory.delete(key);
  } catch {
    memory.set(key, value); // quota or private mode: keep it for this session
  }
}

function rawRemove(key: string): void {
  memory.delete(key);
  try {
    const s = backing();
    if (!s) throw new Error('no storage');
    s.removeItem(key);
    removedInMemory.delete(key);
  } catch {
    removedInMemory.add(key);
  }
}

function rawKeys(): string[] {
  const keys = new Set<string>(memory.keys());
  try {
    const s = backing();
    if (s) for (let i = 0; i < s.length; i += 1) { const k = s.key(i); if (k) keys.add(k); }
  } catch { /* ignore */ }
  return [...keys].filter((k) => !removedInMemory.has(k));
}

/** Test helper: forget the session copies. */
export function _resetMemoryForTests(): void {
  memory.clear();
  removedInMemory.clear();
  warned.clear();
}

function isRegistered(key: string): boolean {
  if (key === VERSIONS_KEY) return true;
  if (DEFS[key] && !DEFS[key].prefix) return true;
  return Object.entries(DEFS).some(([name, d]) => d.prefix && key.startsWith(name));
}

function fullKey(key: StorageKey, suffix: string | number = ''): string {
  const def = DEFS[key];
  if (def.prefix && suffix === '') throw new Error(`storage key "${key}" needs a suffix`);
  return def.prefix ? `${key}${suffix}` : key;
}

// ---- typed API --------------------------------------------------------------------------------

export function getString(key: StorageKey, suffix: string | number = ''): string | null {
  return rawGet(fullKey(key, suffix));
}

export function setString(key: StorageKey, value: string, suffix: string | number = ''): void {
  rawSet(fullKey(key, suffix), value);
}

export function removeKey(key: StorageKey, suffix: string | number = ''): void {
  rawRemove(fullKey(key, suffix));
}

/** A flag stored as text: true when the stored value equals `trueValue` (default "true"). */
export function getBool(key: StorageKey, fallback: boolean, trueValue = 'true', suffix: string | number = ''): boolean {
  const v = getString(key, suffix);
  return v === null ? fallback : v === trueValue;
}

/** Parsed JSON, or `fallback` when the key is missing or its value is broken. */
export function getJSON<T>(key: StorageKey, fallback: T, suffix: string | number = ''): T {
  const raw = getString(key, suffix);
  if (raw === null) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed === null || parsed === undefined ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

export function setJSON(key: StorageKey, value: unknown, suffix: string | number = ''): void {
  let raw: string;
  try {
    raw = JSON.stringify(value);
  } catch {
    return; // not serialisable
  }
  if (raw !== undefined) rawSet(fullKey(key, suffix), raw);
}

/**
 * Storage-shaped adapter (getItem, setItem, removeItem, length, key) for code that takes a `Storage`
 * parameter (assistant history, note drafts, LinkedIn prefs, visits). Same safety as the typed API;
 * logs once when a key is not in the registry.
 */
export const appStorage: Storage = {
  get length() { return rawKeys().length; },
  key: (i: number) => rawKeys()[i] ?? null,
  getItem: (k: string) => { warnUnknown(k); return rawGet(k); },
  setItem: (k: string, v: string) => { warnUnknown(k); rawSet(k, String(v)); },
  removeItem: (k: string) => rawRemove(k),
  clear: () => { rawKeys().forEach(rawRemove); },
};

function warnUnknown(key: string): void {
  if (isRegistered(key) || warned.has(key)) return;
  warned.add(key);
  console.warn(`[storage] key "${key}" is not in the registry (utils/storage.ts)`);
}

/** Call `cb` when `key` changes in another tab or window (the `storage` event). Returns the unsubscribe. */
export function subscribe(key: StorageKey, cb: (value: string | null) => void, suffix: string | number = ''): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const full = fullKey(key, suffix);
  const handler = (e: StorageEvent) => {
    if (e.key === null || e.key === full) cb(rawGet(full));
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}

// ---- versions and migration -------------------------------------------------------------------

function readVersions(): Record<string, number> {
  try {
    const parsed = JSON.parse(rawGet(VERSIONS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

const ctx: MigrateContext = {
  read: rawGet,
  write: (k, v) => (v === null ? rawRemove(k) : rawSet(k, v)),
};

/**
 * Bring every stored value to the current version. Safe to run on every load and more than once:
 * a key already at its version is not touched. Never throws; a failing step leaves the value as it is.
 */
export function runStorageMigrations(): void {
  const versions = readVersions();
  let changed = false;
  for (const [name, def] of Object.entries(DEFS)) {
    if (def.prefix) continue; // prefixed keys get a migration when one is needed
    const from = versions[name] ?? def.legacyVersion?.(ctx) ?? 1;
    if (from < def.version) {
      try {
        const old = rawGet(name);
        if (old !== null && def.migrate) {
          const next = def.migrate(old, from, ctx);
          if (next === null) rawRemove(name);
          else if (next !== old) rawSet(name, next);
        }
      } catch { /* leave the value as it is */ }
    }
    if (versions[name] !== def.version) { versions[name] = def.version; changed = true; }
    def.legacyKeys?.forEach(rawRemove);
  }
  if (changed) rawSet(VERSIONS_KEY, JSON.stringify(versions));
}

/**
 * Forget this device's view preferences (orders, collapsed state, filters, appearance) so the app
 * opens with its defaults. Data kept on the device (assistant chats, drafts, visits) stays.
 * Returns the keys that were removed.
 */
export function resetStaleView(): string[] {
  const names = Object.entries(DEFS).filter(([, d]) => d.view);
  const removed: string[] = [];
  for (const k of rawKeys()) {
    if (names.some(([name, d]) => (d.prefix ? k.startsWith(name) : k === name))) {
      rawRemove(k);
      removed.push(k);
    }
  }
  return removed;
}
