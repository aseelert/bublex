/**
 * Line and word diff for the AI Rewrite preview (BL-020).
 *
 * Pure, dependency-free. A longest-common-subsequence diff on lines; when a block of removed
 * lines is directly followed by a block of added lines, the lines are paired up and get a word
 * level diff (`segments`) so a changed comma or word is easy to spot instead of a whole red/green line.
 */

export type DiffKind = 'same' | 'removed' | 'added';

export interface DiffSegment {
  kind: DiffKind;
  text: string;
}

export interface DiffRow {
  kind: DiffKind;
  text: string;
  /** Word-level breakdown, only for paired removed/added lines. */
  segments?: DiffSegment[];
}

export interface DiffSummary {
  added: number;
  removed: number;
  unchanged: number;
  changed: boolean;
}

/** Above this many cells (n*m) the exact diff is skipped to keep the editor responsive. */
const MAX_CELLS = 4_000_000;

interface Op<T> {
  kind: DiffKind;
  value: T;
}

/** Generic LCS diff; returns null when the input is too large for the quadratic table. */
function lcsDiff<T>(a: T[], b: T[], same: (x: T, y: T) => boolean = (x, y) => x === y): Op<T>[] | null {
  const n = a.length;
  const m = b.length;
  // Trim the common prefix/suffix first: typical rewrites keep most of the text.
  let start = 0;
  while (start < n && start < m && same(a[start], b[start])) start++;
  let endA = n;
  let endB = m;
  while (endA > start && endB > start && same(a[endA - 1], b[endB - 1])) {
    endA--;
    endB--;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  if (midA.length * midB.length > MAX_CELLS) return null;
  const rows = midA.length;
  const cols = midB.length;
  const table: Uint32Array[] = Array.from({ length: rows + 1 }, () => new Uint32Array(cols + 1));
  for (let i = rows - 1; i >= 0; i--) {
    for (let j = cols - 1; j >= 0; j--) {
      table[i][j] = same(midA[i], midB[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const ops: Op<T>[] = [];
  for (let i = 0; i < start; i++) ops.push({ kind: 'same', value: a[i] });
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (same(midA[i], midB[j])) {
      ops.push({ kind: 'same', value: midA[i] });
      i++;
      j++;
    } else if (table[i + 1][j] >= table[i][j + 1]) {
      ops.push({ kind: 'removed', value: midA[i++] });
    } else {
      ops.push({ kind: 'added', value: midB[j++] });
    }
  }
  while (i < rows) ops.push({ kind: 'removed', value: midA[i++] });
  while (j < cols) ops.push({ kind: 'added', value: midB[j++] });
  for (let k = endA; k < n; k++) ops.push({ kind: 'same', value: a[k] });
  return ops;
}

/** Split into words and the whitespace between them, so joining the tokens restores the text. */
export function tokenize(text: string): string[] {
  return text.match(/\s+|[^\s]+/g) ?? [];
}

/** Word-level diff of two single lines as merged segments. */
export function diffWords(before: string, after: string): DiffSegment[] {
  const ops = lcsDiff(tokenize(before), tokenize(after));
  if (!ops) return [{ kind: 'removed', text: before }, { kind: 'added', text: after }];
  const merged: DiffSegment[] = [];
  for (const op of ops) {
    const last = merged[merged.length - 1];
    if (last && last.kind === op.kind) last.text += op.value;
    else merged.push({ kind: op.kind, text: op.value });
  }
  return merged;
}

/** Line diff of `before` -> `after`, with word segments for lines that were edited in place. */
export function diffLines(before: string, after: string): DiffRow[] {
  const a = before.length ? before.split('\n') : [];
  const b = after.length ? after.split('\n') : [];
  const ops = lcsDiff(a, b);
  if (!ops) {
    return [...a.map((text): DiffRow => ({ kind: 'removed', text })), ...b.map((text): DiffRow => ({ kind: 'added', text }))];
  }
  const rows: DiffRow[] = [];
  let k = 0;
  while (k < ops.length) {
    if (ops[k].kind === 'same') {
      rows.push({ kind: 'same', text: ops[k].value });
      k++;
      continue;
    }
    const removed: string[] = [];
    const added: string[] = [];
    while (k < ops.length && ops[k].kind !== 'same') {
      (ops[k].kind === 'removed' ? removed : added).push(ops[k].value);
      k++;
    }
    const paired = Math.min(removed.length, added.length);
    for (let p = 0; p < removed.length; p++) {
      rows.push({ kind: 'removed', text: removed[p], segments: p < paired ? diffWords(removed[p], added[p]).filter((s) => s.kind !== 'added') : undefined });
    }
    for (let p = 0; p < added.length; p++) {
      rows.push({ kind: 'added', text: added[p], segments: p < paired ? diffWords(removed[p], added[p]).filter((s) => s.kind !== 'removed') : undefined });
    }
  }
  return rows;
}

export function summarizeDiff(rows: DiffRow[]): DiffSummary {
  const added = rows.filter((r) => r.kind === 'added').length;
  const removed = rows.filter((r) => r.kind === 'removed').length;
  return { added, removed, unchanged: rows.length - added - removed, changed: added + removed > 0 };
}
