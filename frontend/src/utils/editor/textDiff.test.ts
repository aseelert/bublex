import { describe, expect, it } from 'vitest';
import { diffLines, diffWords, summarizeDiff, tokenize } from './textDiff';
import { makeUndoEntry, undoNeedsConfirmation, undoResult } from './rewriteUndo';

describe('tokenize', () => {
  it('keeps whitespace so tokens join back to the text', () => {
    const text = 'Hello,  big\tworld';
    expect(tokenize(text).join('')).toBe(text);
  });
});

describe('diffLines', () => {
  it('reports no change for equal text', () => {
    const rows = diffLines('a\nb', 'a\nb');
    expect(rows.map((r) => r.kind)).toEqual(['same', 'same']);
    expect(summarizeDiff(rows).changed).toBe(false);
  });

  it('marks added and removed lines', () => {
    const rows = diffLines('one\ntwo\nthree', 'one\nthree\nfour');
    expect(rows.map((r) => `${r.kind}:${r.text}`)).toEqual(['same:one', 'removed:two', 'same:three', 'added:four']);
    expect(summarizeDiff(rows)).toEqual({ added: 1, removed: 1, unchanged: 2, changed: true });
  });

  it('pairs an edited line and gives it word segments', () => {
    const rows = diffLines('The cat sat on teh mat', 'The cat sat on the mat');
    expect(rows).toHaveLength(2);
    const removed = rows[0].segments!;
    const added = rows[1].segments!;
    expect(removed.some((s) => s.kind === 'removed' && s.text === 'teh')).toBe(true);
    expect(added.some((s) => s.kind === 'added' && s.text === 'the')).toBe(true);
    expect(removed.map((s) => s.text).join('')).toBe('The cat sat on teh mat');
    expect(added.map((s) => s.text).join('')).toBe('The cat sat on the mat');
  });

  it('handles empty sides', () => {
    expect(diffLines('', 'x').map((r) => r.kind)).toEqual(['added']);
    expect(diffLines('x', '').map((r) => r.kind)).toEqual(['removed']);
    expect(diffLines('', '')).toEqual([]);
  });

  it('does not run the quadratic table on huge inputs', () => {
    const big = Array.from({ length: 2500 }, (_, i) => `a${i}`).join('\n');
    const other = Array.from({ length: 2500 }, (_, i) => `b${i}`).join('\n');
    const rows = diffLines(big, other);
    expect(summarizeDiff(rows).removed).toBe(2500);
  });
});

describe('diffWords', () => {
  it('merges neighbouring tokens of the same kind', () => {
    const segs = diffWords('a b c', 'a x y c');
    expect(segs.map((s) => s.kind)).toEqual(['same', 'removed', 'added', 'same']);
  });
});

describe('rewrite undo', () => {
  it('creates no entry when nothing changed', () => {
    expect(makeUndoEntry('same', 'same')).toBeNull();
  });

  it('restores the text from before the apply', () => {
    const entry = makeUndoEntry('old', 'new')!;
    expect(undoResult(entry)).toBe('old');
  });

  it('asks for confirmation only when the text was edited after applying', () => {
    const entry = makeUndoEntry('old', 'new')!;
    expect(undoNeedsConfirmation(entry, 'new')).toBe(false);
    expect(undoNeedsConfirmation(entry, 'new plus my edit')).toBe(true);
  });
});
