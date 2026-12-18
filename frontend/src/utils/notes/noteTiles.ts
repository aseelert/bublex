/**
 * The context tiles next to a note (BubbleContextTiles): which ones exist, which the user folded and which
 * the user hid. Both are view preferences of this device, kept through utils/storage.ts:
 *  - `bentoClosedTiles`: folded to the header (the arrow in a tile header);
 *  - `bentoHiddenTiles`: not shown at all ("Hide this tile" in a tile header, or the switches in
 *    Settings → Appearance → "Tiles next to a note"). Nothing is hidden by default, so a fresh profile and an
 *    old saved profile (without the key) show every tile; "Reset view" brings every tile back.
 * Only the tile is hidden: the data and functions behind it (summaries, activities, links, REST, MCP) stay.
 */
import { useEffect, useState } from 'react';
import { getJSON, setJSON, subscribe } from '../storage';

/** Every key a tile can be folded under ('customers' is an older tile, now part of People; kept for saved values). */
export const SIDE_TILE_KEYS = ['actions', 'related', 'links', 'team', 'customers', 'tags', 'keywords', 'attachments', 'ai'] as const;
export type SideTileKey = (typeof SIDE_TILE_KEYS)[number];

/** The tiles the user can hide, in the order Settings lists them (AI summary first, as on the page). */
export const NOTE_TILES: ReadonlyArray<{ key: SideTileKey; label: string; hint: string }> = [
  { key: 'ai', label: 'AI summary', hint: 'The dark speech bubble with the summary, Generate, Activity and the model.' },
  { key: 'actions', label: 'Action items', hint: 'The activities linked to the note.' },
  { key: 'related', label: 'Related notes', hint: 'Notes linked to this one.' },
  { key: 'links', label: 'Links', hint: 'Opportunities and other links of the note.' },
  { key: 'team', label: 'People', hint: 'Your team and the customer contacts on the note.' },
  { key: 'tags', label: 'Tags', hint: 'Free tags of the note.' },
  { key: 'keywords', label: 'Keywords', hint: 'Product names found in the note.' },
  { key: 'attachments', label: 'Attachments', hint: 'Pictures and files of the note.' },
];

const HIDEABLE = new Set<SideTileKey>(NOTE_TILES.map(t => t.key));
const CHANGED = 'bublex-note-tiles-hidden';

function clean(raw: unknown): SideTileKey[] {
  return (Array.isArray(raw) ? raw : []).filter((k, i, a): k is SideTileKey => HIDEABLE.has(k) && a.indexOf(k) === i);
}

/** The folded tiles (unknown or broken saved values are dropped). */
export function getClosedTiles(): Set<SideTileKey> {
  const raw = getJSON<unknown>('bentoClosedTiles', []);
  return new Set((Array.isArray(raw) ? raw : []).filter((k): k is SideTileKey => (SIDE_TILE_KEYS as readonly string[]).includes(k)));
}

export function saveClosedTiles(keys: Set<SideTileKey>): void {
  setJSON('bentoClosedTiles', [...keys]);
}

/** The hidden tiles; empty when nothing was saved. */
export function getHiddenTiles(): SideTileKey[] {
  return clean(getJSON<unknown>('bentoHiddenTiles', []));
}

/** Hides or shows one tile and tells every open view in this window (other windows hear the storage event). */
export function setTileHidden(key: SideTileKey, hidden: boolean): SideTileKey[] {
  const now = getHiddenTiles().filter(k => k !== key);
  const next = hidden && HIDEABLE.has(key) ? [...now, key] : now;
  setJSON('bentoHiddenTiles', next);
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CHANGED));
  return next;
}

/** The hidden tiles as React state, kept in step with Settings and with other tabs. */
export function useHiddenNoteTiles(): Set<SideTileKey> {
  const [hidden, setHidden] = useState<Set<SideTileKey>>(() => new Set(getHiddenTiles()));
  useEffect(() => {
    const reload = () => setHidden(new Set(getHiddenTiles()));
    window.addEventListener(CHANGED, reload);
    const off = subscribe('bentoHiddenTiles', reload);
    return () => { window.removeEventListener(CHANGED, reload); off(); };
  }, []);
  return hidden;
}
