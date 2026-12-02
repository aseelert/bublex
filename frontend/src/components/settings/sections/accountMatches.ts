import type { AccountMatchState, SourceAccount } from '../../../services/api';

/** Value of "Don't sync" in account_map. */
export const DONT_SYNC = -1;

/** A row's choice in the draft: a Bublex account id, DONT_SYNC, or null = automatic (no entry in account_map). */
export type MatchChoice = number | null;

/** Name aliases as editable text: "short = long1, long2" per line, and back. */
export const aliasesToText = (aliases: Record<string, string[]>) =>
  Object.entries(aliases).map(([short, longs]) => `${short} = ${longs.join(', ')}`).join('\n');

/** Lines without "=", without a short name or without any long name are left out; a repeated short name adds to the first. */
export const textToAliases = (text: string): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf('=');
    if (at < 0) continue;
    const short = line.slice(0, at).trim();
    const longs = line.slice(at + 1).split(',').map((l) => l.trim()).filter(Boolean);
    if (!short || !longs.length) continue;
    out[short] = [...(out[short] ?? []), ...longs.filter((l) => !(out[short] ?? []).includes(l))];
  }
  return out;
};

/** The choice shown for a row: the unsaved change when there is one, else the saved entry. */
export const choiceOf = (row: SourceAccount, changes: Record<string, MatchChoice>): MatchChoice =>
  row.key in changes ? changes[row.key] : row.mapped;

/** The full account_map to send: the saved map with the changes applied (automatic removes the entry). */
export const applyChanges = (saved: Record<string, number>, changes: Record<string, MatchChoice>) => {
  const map = { ...saved };
  for (const [key, choice] of Object.entries(changes)) {
    if (choice === null) delete map[key];
    else map[key] = choice;
  }
  return map;
};

/** Saved states counted for the header: matched (explicit or automatic), unmatched, not synced. */
export const matchCounts = (rows: SourceAccount[]) => {
  const n = (...states: AccountMatchState[]) => rows.filter((r) => states.includes(r.state)).length;
  return { matched: n('mapped', 'auto'), unmatched: n('unmatched'), skipped: n('skipped') };
};

/** Unmatched first, then by title; optionally only unmatched, and only rows whose title or key contains `query`. */
export const visibleRows = (rows: SourceAccount[], onlyUnmatched: boolean, query: string) => {
  const q = query.trim().toLowerCase();
  return rows
    .filter((r) => (!onlyUnmatched || r.state === 'unmatched') && (!q || r.title.toLowerCase().includes(q) || r.key.toLowerCase().includes(q)))
    .sort((a, b) => Number(b.state === 'unmatched') - Number(a.state === 'unmatched') || a.title.localeCompare(b.title));
};

export const SOURCE_LABEL: Record<SourceAccount['source'], string> = { wiki: 'Wiki', presales_loop: 'PreSales Loop', monday: 'monday.com' };
