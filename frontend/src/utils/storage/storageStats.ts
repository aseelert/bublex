/** Pure helpers for the Storage card (Settings > Databases > SQLite). */
export interface StorageTable { name: string; rows: number; table_bytes: number; index_bytes: number; total_bytes: number; indexes: { name: string; bytes: number }[] }

export function formatBytes(bytes: number | null | undefined): string {
  const b = Number(bytes);
  if (!b || b < 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), units.length - 1);
  const v = b / Math.pow(1024, i);
  return `${i === 0 ? v : parseFloat(v.toFixed(v >= 100 ? 0 : 1))} ${units[i]}`;
}

/** Share in percent (0..100, one decimal); 0 when the whole is 0. */
export function sharePercent(part: number, whole: number): number {
  if (!whole || whole <= 0 || !part || part <= 0) return 0;
  return Math.round(Math.min(part / whole, 1) * 1000) / 10;
}

export interface StackSegment { key: 'tables' | 'indexes' | 'free'; bytes: number; pct: number }

/** Segments of the stacked bar; percentages add up to 100 (the remainder goes to tables). */
export function stackSegments(tablesBytes: number, indexesBytes: number, freeBytes: number): StackSegment[] {
  const total = tablesBytes + indexesBytes + freeBytes;
  const idx = sharePercent(indexesBytes, total);
  const free = sharePercent(freeBytes, total);
  const tables = total > 0 ? Math.round((100 - idx - free) * 10) / 10 : 0;
  return [
    { key: 'tables', bytes: tablesBytes, pct: tables },
    { key: 'indexes', bytes: indexesBytes, pct: idx },
    { key: 'free', bytes: freeBytes, pct: free },
  ];
}

/** Biggest tables first, with their share of the sum of all tables. */
export function rankTables(tables: StorageTable[], limit = 8): (StorageTable & { share: number })[] {
  const sum = tables.reduce((s, t) => s + t.total_bytes, 0);
  return [...tables].sort((a, b) => b.total_bytes - a.total_bytes).slice(0, limit)
    .map((t) => ({ ...t, share: sharePercent(t.total_bytes, sum) }));
}

/** Plain-language hints. */
export function storageHints(freeBytes: number, attachmentBytes: number, tablesTotal: number): string[] {
  const hints: string[] = [];
  if (freeBytes >= 1024 * 1024) hints.push(`Free pages: ${formatBytes(freeBytes)} can be reclaimed by compacting.`);
  if (tablesTotal > 0 && attachmentBytes / tablesTotal >= 0.5) hints.push('Most of the space is attachments; text notes are small.');
  return hints;
}
