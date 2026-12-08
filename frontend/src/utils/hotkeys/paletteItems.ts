/** Matching and "recent items" storage for the command palette (pure, tested). */

import { appStorage } from '../storage';
/** 0 = no match. Exact 100, prefix 90, word prefix 80, contains 70, letters in order up to 60. */
export function fuzzyScore(text: string, query: string): number {
  const t = text.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q) return 1;
  if (t === q) return 100;
  if (t.startsWith(q)) return 90;
  if (t.split(/[\s\-_/.,:]+/).some((w) => w.startsWith(q))) return 80;
  if (t.includes(q)) return 70;
  let score = 0;
  let from = 0;
  for (const ch of q) {
    if (ch === ' ') continue;
    const at = t.indexOf(ch, from);
    if (at === -1) return 0;
    score += 50 / (at - from + 1);
    from = at + 1;
  }
  return Math.max(1, Math.min(score, 60));
}

export type PaletteKind = 'recent' | 'account' | 'note' | 'activity' | 'page' | 'action';

export interface PaletteItem {
  key: string;
  kind: PaletteKind;
  title: string;
  subtitle?: string;
  /** Extra words that also match (synonyms, e.g. "dark mode" for the theme toggle). */
  keywords?: string;
  /** Shortcut hint shown on the right. */
  hint?: string;
  /** The title is an account name (it gets masked when masking is on). */
  isAccount?: boolean;
  /** Sort weight for equal scores, higher first. */
  weight?: number;
}

const bestScore = (item: PaletteItem, query: string) =>
  Math.max(fuzzyScore(item.title, query), item.keywords ? fuzzyScore(item.keywords, query) * 0.9 : 0, item.subtitle ? fuzzyScore(item.subtitle, query) * 0.5 : 0);

/** Items that match the query, best first. An empty query keeps the given order. */
export function filterPaletteItems<T extends PaletteItem>(items: T[], query: string, limit = 30): T[] {
  if (!query.trim()) return items.slice(0, limit);
  return items
    .map((item, i) => ({ item, i, s: bestScore(item, query) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || (b.item.weight ?? 0) - (a.item.weight ?? 0) || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.item);
}

export interface RecentEntry { key: string; kind: Exclude<PaletteKind, 'recent' | 'action'>; title: string; subtitle?: string; path: string }

export const RECENT_KEY = 'bublex.paletteRecent';
export const RECENT_MAX = 6;

export function loadRecent(): RecentEntry[] {
  try {
    const v = JSON.parse(appStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.key === 'string' && typeof x.path === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function pushRecent(entry: RecentEntry): RecentEntry[] {
  const next = [entry, ...loadRecent().filter((r) => r.key !== entry.key)].slice(0, RECENT_MAX);
  try { appStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
  return next;
}
