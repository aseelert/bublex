/**
 * Pure text transforms for the markdown writing fields (SmartTextarea).
 *
 * Every function takes the current text plus the selection and returns a
 * TextEdit (replace [from, to) with `insert`, then select selStart..selEnd) or
 * null when the key should keep its default browser behaviour. Nothing here
 * touches the DOM, so the logic is unit tested on its own; the DOM glue lives
 * in useEditorKeybindings.
 *
 * Edits are intentionally minimal replacements (not "the whole new value") so
 * the glue can apply them with execCommand('insertText') and keep the native
 * undo stack intact.
 */

export interface TextState {
  value: string;
  selStart: number;
  selEnd: number;
}

export interface TextEdit {
  /** Start of the replaced range in the old value. */
  from: number;
  /** End (exclusive) of the replaced range in the old value. */
  to: number;
  insert: string;
  /** Selection in the NEW value after the edit. */
  selStart: number;
  selEnd: number;
}

const DEFAULT_INDENT = 2;
const LIST_RE = /^( *)([-*+]|\d{1,9}[.)])( +)(\[[ xX]\] +)?/;
const URL_RE = /^(https?:\/\/|mailto:)\S+$/i;

interface ListInfo {
  indent: number;
  marker: string;
  /** Column where the item text (after marker and optional checkbox) starts. */
  contentOffset: number;
  /** Width of "marker + space": the indent a nested child needs. */
  markerWidth: number;
  checkbox: string | null;
}

function parseListLine(line: string): ListInfo | null {
  const m = LIST_RE.exec(line);
  if (!m) return null;
  const indent = m[1].length;
  const markerWidth = m[2].length + m[3].length;
  return {
    indent,
    marker: m[2],
    contentOffset: m[0].length,
    markerWidth,
    checkbox: m[4] ? m[4].trim() : null,
  };
}

function leadingSpaces(line: string): number {
  return /^ */.exec(line)![0].length;
}

interface LineSpan {
  index: number;
  start: number;
  end: number; // exclusive, without the newline
}

/** Splits into lines with absolute offsets. */
function splitLines(value: string): { lines: string[]; spans: LineSpan[] } {
  const lines = value.split('\n');
  const spans: LineSpan[] = [];
  let pos = 0;
  lines.forEach((l, index) => {
    spans.push({ index, start: pos, end: pos + l.length });
    pos += l.length + 1;
  });
  return { lines, spans };
}

function lineIndexAt(spans: LineSpan[], pos: number): number {
  for (const s of spans) {
    if (pos >= s.start && pos <= s.end) return s.index;
  }
  return spans.length - 1;
}

/** True when `pos` sits inside an open ``` fenced code block. */
export function isInFencedCode(value: string, pos: number): boolean {
  const before = value.slice(0, pos).split('\n');
  // The line the caret is on counts only up to the caret; a fence line itself is not "inside".
  let open = false;
  for (let i = 0; i < before.length - 1; i += 1) {
    if (/^\s*(```|~~~)/.test(before[i])) open = !open;
  }
  return open;
}

/** Lines touched by the selection; a selection ending at column 0 of a line does not include it. */
function selectedLineRange(state: TextState, spans: LineSpan[]): [number, number] {
  const first = lineIndexAt(spans, state.selStart);
  let last = lineIndexAt(spans, state.selEnd);
  if (state.selEnd > state.selStart && last > first && state.selEnd === spans[last].start) {
    last -= 1;
  }
  return [first, last];
}

function mapPosition(
  pos: number,
  spans: LineSpan[],
  changes: Map<number, number>,
  firstLine: number,
  lastLine: number,
  newLineStarts: number[],
  stickToLineStart = false,
): number {
  const idx = lineIndexAt(spans, pos);
  if (idx < firstLine) return pos;
  if (idx > lastLine) {
    let total = 0;
    for (let i = firstLine; i <= lastLine; i += 1) total += changes.get(i) ?? 0;
    return pos + total;
  }
  const change = changes.get(idx) ?? 0;
  const offset = pos - spans[idx].start;
  // A range that starts at column 0 keeps starting there so the added indent stays selected.
  const newOffset =
    change >= 0 ? (stickToLineStart && offset === 0 ? 0 : offset + change) : Math.max(0, offset + change);
  return newLineStarts[idx - firstLine] + newOffset;
}

/** Indent that nests `lines[idx]` under the previous list item, or a sensible default. */
function indentDelta(lines: string[], idx: number): number {
  const info = parseListLine(lines[idx]);
  if (!info) return DEFAULT_INDENT;
  for (let i = idx - 1; i >= 0; i -= 1) {
    if (lines[i].trim() === '') break;
    const prev = parseListLine(lines[i]);
    if (prev && prev.indent <= info.indent) {
      const target = prev.indent + prev.markerWidth;
      if (target > info.indent) return target - info.indent;
      break;
    }
  }
  return info.markerWidth;
}

/** Spaces to remove to move `lines[idx]` one level out. */
function outdentDelta(lines: string[], idx: number): number {
  const cur = leadingSpaces(lines[idx]);
  if (cur === 0) return 0;
  const info = parseListLine(lines[idx]);
  if (info) {
    for (let i = idx - 1; i >= 0; i -= 1) {
      if (lines[i].trim() === '') break;
      const prev = parseListLine(lines[i]);
      if (prev && prev.indent < info.indent) return info.indent - prev.indent;
    }
    return cur;
  }
  return Math.min(cur, DEFAULT_INDENT);
}

function shiftLines(state: TextState, direction: 1 | -1): TextEdit | null {
  const { value, selStart, selEnd } = state;
  const { lines, spans } = splitLines(value);
  const [first, last] = selectedLineRange(state, spans);

  // One delta for the whole block (from its first non-blank line) keeps relative nesting intact.
  let anchor = first;
  while (anchor < last && lines[anchor].trim() === '') anchor += 1;
  const delta = direction === 1 ? indentDelta(lines, anchor) : outdentDelta(lines, anchor);

  const changes = new Map<number, number>();
  const newLines: string[] = [];
  for (let i = first; i <= last; i += 1) {
    const line = lines[i];
    if (direction === 1) {
      if (line.trim() === '') {
        newLines.push(line);
        changes.set(i, 0);
      } else {
        newLines.push(' '.repeat(delta) + line);
        changes.set(i, delta);
      }
    } else if (line.startsWith('\t')) {
      newLines.push(line.slice(1));
      changes.set(i, -1);
    } else {
      const remove = Math.min(delta, leadingSpaces(line));
      newLines.push(line.slice(remove));
      changes.set(i, -remove);
    }
  }

  const from = spans[first].start;
  const to = spans[last].end;
  const insert = newLines.join('\n');
  if (insert === value.slice(from, to)) return null;

  const newLineStarts: number[] = [];
  let acc = from;
  newLines.forEach((l) => {
    newLineStarts.push(acc);
    acc += l.length + 1;
  });
  return {
    from,
    to,
    insert,
    selStart: mapPosition(selStart, spans, changes, first, last, newLineStarts, selStart !== selEnd),
    selEnd: mapPosition(selEnd, spans, changes, first, last, newLineStarts),
  };
}

/**
 * Tab. A caret on a plain line inserts two spaces; a list line, a range or a
 * multi-line selection indents the touched lines (nesting under the previous
 * list item so ordered lists get the width they need to stay nested).
 */
export function indent(state: TextState): TextEdit {
  const { value, selStart, selEnd } = state;
  const { lines, spans } = splitLines(value);
  const collapsed = selStart === selEnd;
  const lineIdx = lineIndexAt(spans, selStart);
  if (collapsed && !parseListLine(lines[lineIdx])) {
    const insert = ' '.repeat(DEFAULT_INDENT);
    return { from: selStart, to: selEnd, insert, selStart: selStart + insert.length, selEnd: selStart + insert.length };
  }
  // shiftLines only returns null when nothing changes, which cannot happen when indenting.
  return shiftLines(state, 1)!;
}

/** Shift+Tab. Returns null when there is nothing to remove (caller still swallows the key). */
export function outdent(state: TextState): TextEdit | null {
  return shiftLines(state, -1);
}

function nextMarker(marker: string): string {
  const m = /^(\d+)([.)])$/.exec(marker);
  if (!m) return marker;
  return `${Number(m[1]) + 1}${m[2]}`;
}

/**
 * Enter. Continues a markdown list ("-", "*", "+", "1.", and "[ ]" checkboxes),
 * ends it on an empty item (one level out when nested) and otherwise keeps the
 * current line's indentation. Returns null to keep the browser default.
 */
export function onEnter(state: TextState): TextEdit | null {
  const { value, selStart, selEnd } = state;
  if (selStart !== selEnd) return null;
  if (isInFencedCode(value, selStart)) {
    return keepIndent(state);
  }
  const { lines, spans } = splitLines(value);
  const idx = lineIndexAt(spans, selStart);
  const line = lines[idx];
  const span = spans[idx];
  const info = parseListLine(line);
  if (!info) return keepIndent(state);

  const col = selStart - span.start;
  if (col < info.contentOffset) return null; // caret inside the marker: plain Enter

  const text = line.slice(info.contentOffset);
  if (text.trim() === '') {
    // Empty item: outdent when nested, otherwise end the list by clearing the marker.
    if (info.indent > 0) {
      const remove = outdentDelta(lines, idx);
      const newLine = line.slice(remove);
      const caret = span.start + newLine.length;
      return { from: span.start, to: span.end, insert: newLine, selStart: caret, selEnd: caret };
    }
    return { from: span.start, to: span.end, insert: '', selStart: span.start, selEnd: span.start };
  }

  const prefix =
    ' '.repeat(info.indent) +
    nextMarker(info.marker) +
    ' ' +
    (info.checkbox ? '[ ] ' : '');
  const insert = '\n' + prefix;
  const caret = selStart + insert.length;
  return { from: selStart, to: selEnd, insert, selStart: caret, selEnd: caret };
}

/** Enter on an indented non-list line keeps the indentation (handy inside code fences). */
function keepIndent(state: TextState): TextEdit | null {
  const { value, selStart } = state;
  const { lines, spans } = splitLines(value);
  const idx = lineIndexAt(spans, selStart);
  const lead = /^[ \t]*/.exec(lines[idx])![0];
  // Only the part of the indentation left of the caret is carried over.
  const carry = lead.slice(0, Math.max(0, Math.min(lead.length, selStart - spans[idx].start)));
  if (!carry) return null;
  const insert = '\n' + carry;
  const caret = selStart + insert.length;
  return { from: selStart, to: state.selEnd, insert, selStart: caret, selEnd: caret };
}

export type WrapKind = 'bold' | 'italic';

const WRAP_MARKER: Record<WrapKind, string> = { bold: '**', italic: '*' };

/**
 * Cmd/Ctrl+B and +I. Wraps the selection, unwraps when it is already wrapped
 * (markers inside or just outside the selection) and, with no selection,
 * inserts an empty pair with the caret in the middle.
 */
export function wrapSelection(state: TextState, kind: WrapKind): TextEdit {
  const { value, selStart, selEnd } = state;
  const mark = WRAP_MARKER[kind];
  const len = mark.length;
  const selected = value.slice(selStart, selEnd);

  const outsideBefore = value.slice(selStart - len, selStart) === mark;
  const outsideAfter = value.slice(selEnd, selEnd + len) === mark;
  // For italic, "**x**" is bold, not italic: do not treat one half of a bold pair as an italic wrapper.
  const adjacentStar = (pos: number) => value[pos] === '*';
  const italicClash =
    kind === 'italic' && (adjacentStar(selStart - len - 1) || adjacentStar(selEnd + len));

  if (selected && outsideBefore && outsideAfter && !italicClash) {
    return {
      from: selStart - len,
      to: selEnd + len,
      insert: selected,
      selStart: selStart - len,
      selEnd: selEnd - len,
    };
  }
  if (
    selected.length >= len * 2 &&
    selected.startsWith(mark) &&
    selected.endsWith(mark) &&
    !(kind === 'italic' && selected.startsWith('**'))
  ) {
    const inner = selected.slice(len, selected.length - len);
    return { from: selStart, to: selEnd, insert: inner, selStart, selEnd: selStart + inner.length };
  }
  const insert = mark + selected + mark;
  if (!selected) {
    return { from: selStart, to: selEnd, insert, selStart: selStart + len, selEnd: selStart + len };
  }
  return { from: selStart, to: selEnd, insert, selStart: selStart + len, selEnd: selStart + len + selected.length };
}

/**
 * Cmd/Ctrl+K. Selected text becomes [text](|) with the caret in the URL part;
 * a selected URL becomes [link](url) with "link" selected; no selection
 * inserts []() with the caret in the label.
 */
export function makeLink(state: TextState): TextEdit {
  const { value, selStart, selEnd } = state;
  const selected = value.slice(selStart, selEnd);
  if (!selected) {
    return { from: selStart, to: selEnd, insert: '[]()', selStart: selStart + 1, selEnd: selStart + 1 };
  }
  if (URL_RE.test(selected.trim())) {
    const insert = `[link](${selected.trim()})`;
    return { from: selStart, to: selEnd, insert, selStart: selStart + 1, selEnd: selStart + 5 };
  }
  const insert = `[${selected}]()`;
  const caret = selStart + selected.length + 3;
  return { from: selStart, to: selEnd, insert, selStart: caret, selEnd: caret };
}

/** Pasting a single URL over selected single-line text makes a markdown link. Otherwise null. */
export function pasteOverSelection(state: TextState, clipboardText: string): TextEdit | null {
  const { value, selStart, selEnd } = state;
  if (selStart === selEnd) return null;
  const selected = value.slice(selStart, selEnd);
  if (selected.includes('\n')) return null;
  const url = clipboardText.trim();
  if (!URL_RE.test(url)) return null;
  const insert = `[${selected}](${url})`;
  const caret = selStart + insert.length;
  return { from: selStart, to: selEnd, insert, selStart: caret, selEnd: caret };
}

/**
 * Cmd/Ctrl+Shift+X. Cycles the touched lines: plain/list line gets "[ ]",
 * "[ ]" becomes "[x]", "[x]" goes back to "[ ]". The first line decides the
 * direction for the whole selection.
 */
export function toggleCheckbox(state: TextState): TextEdit {
  const { value, selStart, selEnd } = state;
  const { lines, spans } = splitLines(value);
  const [first, last] = selectedLineRange(state, spans);
  const firstInfo = parseListLine(lines[first]);
  const target = firstInfo?.checkbox === '[ ]' ? '[x]' : '[ ]';

  const changes = new Map<number, number>();
  const newLines: string[] = [];
  for (let i = first; i <= last; i += 1) {
    const line = lines[i];
    const info = parseListLine(line);
    let out: string;
    if (info && info.checkbox) {
      out = line.replace(/\[[ xX]\]/, target);
    } else if (info) {
      out = line.slice(0, info.contentOffset) + `${target} ` + line.slice(info.contentOffset);
    } else if (line.trim() === '') {
      out = line;
    } else {
      const lead = leadingSpaces(line);
      out = line.slice(0, lead) + `- ${target} ` + line.slice(lead);
    }
    changes.set(i, out.length - line.length);
    newLines.push(out);
  }
  const from = spans[first].start;
  const to = spans[last].end;
  const newLineStarts: number[] = [];
  let acc = from;
  newLines.forEach((l) => {
    newLineStarts.push(acc);
    acc += l.length + 1;
  });
  return {
    from,
    to,
    insert: newLines.join('\n'),
    selStart: mapPosition(selStart, spans, changes, first, last, newLineStarts, selStart !== selEnd),
    selEnd: mapPosition(selEnd, spans, changes, first, last, newLineStarts),
  };
}
