/**
 * Markdown in and out of the rich-text editor.
 *
 * The note is stored as Markdown; the editor reads it into its own nodes and writes it back after an edit. Whatever
 * the stock transformers of @lexical/markdown do not know would be changed or lost on that way, so this module adds:
 *
 * - tables (with their column alignment),
 * - plain web and mail addresses: their `_`, `*` and `~` are part of the address, not formatting,
 * - lists indented the way CommonMark (and the reading view) reads them, not only by 4 spaces.
 */
import { $createParagraphNode, $getRoot, $isTextNode } from 'lexical';
import type { ElementFormatType, ElementNode, TextNode } from 'lexical';
import {
  TableNode, TableRowNode, TableCellNode, TableCellHeaderStates,
  $createTableNode, $createTableRowNode, $createTableCellNode, $isTableNode, $isTableRowNode, $isTableCellNode,
} from '@lexical/table';
import { $isLinkNode } from '@lexical/link';
import { $isListItemNode, $isListNode } from '@lexical/list';
import type { ListNode } from '@lexical/list';
import { $convertFromMarkdownString, $convertToMarkdownString, TRANSFORMERS as BASE_TRANSFORMERS } from '@lexical/markdown';
import type { ElementTransformer, TextMatchTransformer } from '@lexical/markdown';

// ---- Plain addresses -------------------------------------------------------------------------
// "https://example.com/team_folder/plan_v2.pdf" used to be written back as "team\_folder", which ends the link there.
const BARE_ADDRESS = /(?:https?:\/\/|www\.)[^\s<>[\]"`|]+|(?:[\w.+-]|\\_)+@[\w-]+(?:\.[\w-]+)+/i;
const BARE_ADDRESSES = new RegExp(BARE_ADDRESS.source, 'gi');
const unescapeMarkdown = (text: string) => text.replace(/\\([*_`~\\])/g, '$1');

const BARE_ADDRESS_TRANSFORMER: TextMatchTransformer = {
  dependencies: [],
  export: (node, _exportChildren, exportFormat) => {
    // Inside [text](url) the text is no address of its own and stays escaped; code is never escaped.
    if (!$isTextNode(node) || node.hasFormat('code') || $isLinkNode(node.getParent())) return null;
    const text = node.getTextContent();
    return text.search(BARE_ADDRESS) === -1 ? null : exportFormat(node, text).replace(BARE_ADDRESSES, unescapeMarkdown);
  },
  importRegExp: BARE_ADDRESS,
  regExp: /(?!)/, // nothing to do while typing
  // Returning nothing keeps the address as it is: no formatting is looked for in it. Backslashes that older versions
  // wrote into addresses are taken out again.
  replace: (node: TextNode) => {
    node.setTextContent(unescapeMarkdown(node.getTextContent()));
  },
  type: 'text-match',
};

const INLINE_TRANSFORMERS = [...BASE_TRANSFORMERS, BARE_ADDRESS_TRANSFORMER];

// ---- Lists -----------------------------------------------------------------------------------
const LIST_LINE = /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+)(?=\S)/;
const RULE_LINE = /^[ \t]*([-*_])[ \t]*(?:\1[ \t]*){2,}$/;
const FENCE_LINE = /^[ \t]*(```|~~~)/;
const LEVEL_INDENT = 4; // what @lexical/markdown reads and writes

const columns = (whitespace: string) => {
  let width = 0;
  for (const char of whitespace) width += char === '\t' ? 4 - (width % 4) : 1;
  return width;
};

/** Rewrites the indentation of list lines to 4 spaces per level; the level is the one CommonMark gives them. */
export function normalizeListIndent(markdown: string): string {
  let parents: { level: number; textColumn: number }[] = []; // the open items, outermost first
  let fence = false;
  let blank = false;
  return markdown.split('\n').map((line) => {
    if (FENCE_LINE.test(line)) fence = !fence;
    const wasBlank = blank;
    blank = line.trim() === '';
    if (fence || blank) return line;
    const match = RULE_LINE.test(line) ? null : LIST_LINE.exec(line);
    if (!match) {
      const indent = columns(/^[ \t]*/.exec(line)![0]);
      if (wasBlank) parents = parents.filter((item) => indent >= item.textColumn); // a new paragraph ends the items left of it
      return line;
    }
    const [, space, marker, gap] = match;
    const indent = columns(space);
    while (parents.length > 0 && indent < parents[parents.length - 1].textColumn) parents.pop();
    const parent = parents[parents.length - 1] ?? { level: -1, textColumn: 0 };
    const level = parent.level + 1 + Math.floor((indent - parent.textColumn) / LEVEL_INDENT);
    // At most one level: below "100. " the editor itself indents by 4, which is left of the text
    const textColumn = indent + Math.min(marker.length + columns(gap), LEVEL_INDENT);
    parents.push({ level, textColumn });
    return ' '.repeat(level * LEVEL_INDENT) + line.slice(space.length);
  }).join('\n');
}

/** Number of real items at the top level of a list (an item that only holds a nested list is none). */
const $itemCount = (list: ListNode) => list.getChildren().filter((c) => !$isNestedList(c)).length;
const $isNestedList = (node: unknown) =>
  $isListItemNode(node as never) && (node as ElementNode).getChildrenSize() === 1 && $isListNode((node as ElementNode).getFirstChild());

/**
 * The import starts a new list whenever the kind of list changes, so bullets below a numbered step would leave it.
 * Puts nested items back into the list they belong to, and continues a numbered list after them.
 */
function $joinNestedLists(root: ElementNode) {
  let previous: ListNode | null = null;
  let joined = false;
  for (const node of root.getChildren()) {
    if (!$isListNode(node)) {
      previous = null;
      continue;
    }
    if (previous) {
      let first = node.getFirstChild();
      while (first && $isNestedList(first)) {
        previous.append(first);
        joined = true;
        first = node.getFirstChild();
      }
      const continues = joined && node.getListType() === previous.getListType()
        && (node.getListType() !== 'number' || node.getStart() === previous.getStart() + $itemCount(previous));
      if (continues) previous.append(...node.getChildren());
      if (node.isEmpty()) {
        node.remove();
        continue;
      }
    }
    previous = node;
    joined = false;
  }
}

// ---- Markdown tables -------------------------------------------------------------------------
// Lexical's stock markdown has no tables, so "| a | b |" lines used to show as raw text. Tables are
// found in the markdown before the import (replaced by a placeholder line), turned into real table
// nodes afterwards, and written back as a normal pipe table on export.
const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const TABLE_PLACEHOLDER = '@@bxe-table:';

function splitTableRow(line: string): string[] {
  const t = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

interface MarkdownTable {
  rows: string[][];
  /** Per column, '' when the note sets none. */
  alignments: ElementFormatType[];
}

function columnAlignment(separator: string): ElementFormatType {
  const left = separator.startsWith(':');
  const right = separator.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  return left ? 'left' : '';
}

const SEPARATOR_OF: Partial<Record<ElementFormatType, string>> = { left: ':---', center: ':---:', right: '---:' };

/** Pull pipe tables out of `markdown`; returns the text with placeholders and the parsed tables. */
function extractMarkdownTables(markdown: string): { text: string; tables: MarkdownTable[] } {
  const lines = markdown.split('\n');
  const out: string[] = [];
  const tables: MarkdownTable[] = [];
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && TABLE_ROW_RE.test(line) && i + 1 < lines.length && TABLE_SEPARATOR_RE.test(lines[i + 1]) && lines[i + 1].includes('|')) {
      const rows = [splitTableRow(line)];
      let j = i + 2;
      while (j < lines.length && TABLE_ROW_RE.test(lines[j])) rows.push(splitTableRow(lines[j++]));
      const width = Math.max(...rows.map((r) => r.length));
      tables.push({
        rows: rows.map((r) => Array.from({ length: width }, (_, k) => r[k] ?? '')),
        alignments: splitTableRow(lines[i + 1]).map(columnAlignment),
      });
      out.push('', `${TABLE_PLACEHOLDER}${tables.length - 1}`, '');
      i = j - 1;
    } else {
      out.push(line);
    }
  }
  return { text: out.join('\n'), tables };
}

function $buildTable({ rows, alignments }: MarkdownTable): TableNode {
  const table = $createTableNode();
  rows.forEach((cells, r) => {
    const row = $createTableRowNode();
    cells.forEach((text, column) => {
      const cell = $createTableCellNode(r === 0 ? TableCellHeaderStates.ROW : TableCellHeaderStates.NO_STATUS);
      cell.setFormat(alignments[column] ?? '');
      const para = $createParagraphNode();
      const tmp = $createParagraphNode();
      if (text) $convertFromMarkdownString(text, INLINE_TRANSFORMERS, tmp);
      tmp.getChildren().forEach((n) => para.append(n));
      cell.append(para);
      row.append(cell);
    });
    table.append(row);
  });
  return table;
}

/** Replace the placeholder paragraphs left by extractMarkdownTables with real tables. */
function $insertExtractedTables(tables: MarkdownTable[]) {
  if (tables.length === 0) return;
  $getRoot().getChildren().forEach((node) => {
    const text = node.getTextContent();
    if (!text.startsWith(TABLE_PLACEHOLDER)) return;
    const table = tables[Number(text.slice(TABLE_PLACEHOLDER.length))];
    if (table) node.replace($buildTable(table));
  });
}

const TABLE_TRANSFORMER: ElementTransformer = {
  dependencies: [TableNode, TableRowNode, TableCellNode],
  export: (node, exportChildren) => {
    if (!$isTableNode(node)) return null;
    const rows = node.getChildren().filter($isTableRowNode).map((row) =>
      row.getChildren().filter($isTableCellNode).map((cell) =>
        cell.getChildren().map((c) => ('getChildren' in c ? exportChildren(c as any) : c.getTextContent())).join(' ').replace(/\|/g, '\\|').replace(/\n/g, ' ').trim()),
    );
    if (rows.length === 0) return null;
    const fmt = (cells: string[]) => `| ${cells.join(' | ')} |`;
    const header = node.getChildren().filter($isTableRowNode)[0].getChildren().filter($isTableCellNode);
    const sep = fmt(header.map((cell) => SEPARATOR_OF[cell.getFormatType()] ?? '---'));
    return [fmt(rows[0]), sep, ...rows.slice(1).map(fmt)].join('\n');
  },
  regExp: /(?!)/, // typing never creates a table; the Table button inserts a real one
  replace: () => false,
  type: 'element',
};

/** Everything the editor reads and writes, also for its typing shortcuts. */
export const EDITOR_TRANSFORMERS = [TABLE_TRANSFORMER, ...INLINE_TRANSFORMERS];

/** Replaces the content of the editor with a note's Markdown. */
export function $importMarkdown(markdown: string): void {
  const { text, tables } = extractMarkdownTables(markdown);
  $convertFromMarkdownString(normalizeListIndent(text), EDITOR_TRANSFORMERS);
  $joinNestedLists($getRoot());
  $insertExtractedTables(tables);
}

/** The content of the editor as Markdown. */
export function $exportMarkdown(): string {
  return $convertToMarkdownString(EDITOR_TRANSFORMERS);
}
