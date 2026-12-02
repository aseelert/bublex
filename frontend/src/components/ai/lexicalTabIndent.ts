/**
 * Tab / Shift+Tab inside ordinary paragraphs of the rich-text editor.
 *
 * The editor stores Markdown, where plain leading spaces or a tab either get lost or turn the
 * paragraph into a code block when it is rendered. Four non-breaking spaces (U+00A0) are neither:
 * they keep their width, survive the Markdown round trip and are not treated as indentation.
 * List items use the editor's own nesting instead (see KeybindingsPlugin).
 */
import {
  $createTextNode,
  $isElementNode,
  $isTextNode,
  type ElementNode,
  type RangeSelection,
} from 'lexical';

export const TEXT_INDENT = '    ';
const LEADING_INDENT = /^[  \t]{1,4}/;

/** Top-level blocks touched by the selection, in document order, without duplicates. */
function selectedBlocks(selection: RangeSelection): ElementNode[] {
  const blocks: ElementNode[] = [];
  for (const node of selection.getNodes()) {
    const block = $isElementNode(node) && node.isInline() === false && node.getParent()?.getType() === 'root'
      ? node
      : node.getTopLevelElement();
    if (block && $isElementNode(block) && !blocks.some((b) => b.is(block))) blocks.push(block);
  }
  return blocks;
}

/** Adds one indent level. A caret inserts at the caret; a range indents the start of every block it touches. */
export function $indentSelection(selection: RangeSelection): void {
  if (selection.isCollapsed()) {
    selection.insertText(TEXT_INDENT);
    return;
  }
  for (const block of selectedBlocks(selection)) {
    const first = block.getFirstDescendant();
    if ($isTextNode(first)) {
      first.spliceText(0, 0, TEXT_INDENT, false);
      for (const point of [selection.anchor, selection.focus]) {
        if (point.type === 'text' && point.key === first.getKey()) point.offset += TEXT_INDENT.length;
      }
    } else if (first === null) {
      block.append($createTextNode(TEXT_INDENT));
    }
  }
}

/** Removes up to four leading spaces / non-breaking spaces / a tab from each touched block. Returns true if anything changed. */
export function $outdentSelection(selection: RangeSelection): boolean {
  let changed = false;
  const blocks = selection.isCollapsed()
    ? [selection.anchor.getNode().getTopLevelElement()].filter((b): b is ElementNode => b !== null && $isElementNode(b))
    : selectedBlocks(selection);
  for (const block of blocks) {
    const first = block.getFirstDescendant();
    if (!$isTextNode(first)) continue;
    const match = LEADING_INDENT.exec(first.getTextContent());
    if (!match) continue;
    const removed = match[0].length;
    first.spliceText(0, removed, '', false);
    changed = true;
    for (const point of [selection.anchor, selection.focus]) {
      if (point.type === 'text' && point.key === first.getKey()) point.offset = Math.max(0, point.offset - removed);
    }
  }
  return changed;
}
