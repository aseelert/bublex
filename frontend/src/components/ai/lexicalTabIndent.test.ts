import { describe, expect, it } from 'vitest';
import {
  $createParagraphNode,
  $createRangeSelection,
  $createTextNode,
  $getRoot,
  $isElementNode,
  $setSelection,
  createEditor,
  type LexicalEditor,
} from 'lexical';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { ListItemNode, ListNode } from '@lexical/list';
import { CodeHighlightNode, CodeNode } from '@lexical/code';
import { LinkNode } from '@lexical/link';
import { $convertFromMarkdownString, $convertToMarkdownString, TRANSFORMERS } from '@lexical/markdown';
import { $indentSelection, $outdentSelection, TEXT_INDENT } from './lexicalTabIndent';

function makeEditor(): LexicalEditor {
  return createEditor({
    nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode, CodeNode, CodeHighlightNode, LinkNode],
    onError: (error) => {
      throw error;
    },
  });
}

/** Builds paragraphs, selects from (block a, offset) to (block b, offset), runs fn and returns each block's text. */
function run(
  lines: string[],
  anchor: [number, number],
  focus: [number, number],
  fn: (selection: ReturnType<typeof $createRangeSelection>) => void,
): string[] {
  const editor = makeEditor();
  editor.update(
    () => {
      const root = $getRoot();
      for (const line of lines) {
        const p = $createParagraphNode();
        if (line) p.append($createTextNode(line));
        root.append(p);
      }
      const blocks = root.getChildren().filter($isElementNode);
      const pointFor = (block: (typeof blocks)[number], offset: number, point: { set: (k: string, o: number, t: 'text' | 'element') => void }) => {
        const child = block.getFirstChild();
        if (child) point.set(child.getKey(), offset, 'text');
        else point.set(block.getKey(), 0, 'element');
      };
      const selection = $createRangeSelection();
      pointFor(blocks[anchor[0]], anchor[1], selection.anchor);
      pointFor(blocks[focus[0]], focus[1], selection.focus);
      $setSelection(selection);
      fn(selection);
    },
    { discrete: true },
  );
  return editor.getEditorState().read(() => $getRoot().getChildren().map((b) => b.getTextContent()));
}

describe('Tab indent in ordinary text', () => {
  it('inserts the indent at the caret', () => {
    expect(run(['hello world'], [0, 5], [0, 5], (s) => $indentSelection(s))).toEqual([`hello${TEXT_INDENT} world`]);
  });

  it('indents the start of every selected paragraph', () => {
    const out = run(['one', 'two', 'three'], [0, 1], [1, 2], (s) => $indentSelection(s));
    expect(out).toEqual([`${TEXT_INDENT}one`, `${TEXT_INDENT}two`, 'three']);
  });

  it('indents an empty paragraph', () => {
    expect(run([''], [0, 0], [0, 0], (s) => $indentSelection(s))).toEqual([TEXT_INDENT]);
  });

  it('keeps the selection on the same characters after indenting a range', () => {
    const editor = makeEditor();
    let selectedText = '';
    editor.update(
      () => {
        const p = $createParagraphNode();
        p.append($createTextNode('abcdef'));
        $getRoot().append(p);
        const selection = $createRangeSelection();
        const text = p.getFirstChild()!;
        selection.anchor.set(text.getKey(), 1, 'text');
        selection.focus.set(text.getKey(), 3, 'text');
        $setSelection(selection);
        $indentSelection(selection);
        selectedText = selection.getTextContent();
      },
      { discrete: true },
    );
    expect(selectedText).toBe('bc');
  });

  it('Shift+Tab removes up to one indent level and ignores unindented text', () => {
    expect(run([`${TEXT_INDENT}${TEXT_INDENT}x`], [0, 9], [0, 9], (s) => $outdentSelection(s))).toEqual([`${TEXT_INDENT}x`]);
    expect(run(['  y', 'z'], [0, 0], [1, 1], (s) => $outdentSelection(s))).toEqual(['y', 'z']);
    let changed = true;
    run(['plain'], [0, 2], [0, 2], (s) => {
      changed = $outdentSelection(s);
    });
    expect(changed).toBe(false);
  });

  it('survives the markdown round trip as non-breaking spaces and does not become a code block', () => {
    const editor = makeEditor();
    let markdown = '';
    editor.update(
      () => {
        const p = $createParagraphNode();
        p.append($createTextNode('indented line'));
        $getRoot().append(p);
        const selection = $createRangeSelection();
        selection.anchor.set(p.getFirstChild()!.getKey(), 0, 'text');
        selection.focus.set(p.getFirstChild()!.getKey(), 0, 'text');
        $setSelection(selection);
        $indentSelection(selection);
        markdown = $convertToMarkdownString(TRANSFORMERS);
      },
      { discrete: true },
    );
    expect(markdown).toBe(`${TEXT_INDENT}indented line`);
    expect(markdown.startsWith('    ')).toBe(false); // not four ASCII spaces (would render as a code block)

    const reload = makeEditor();
    let again = '';
    reload.update(() => $convertFromMarkdownString(markdown, TRANSFORMERS), { discrete: true });
    reload.getEditorState().read(() => {
      again = $convertToMarkdownString(TRANSFORMERS);
      expect($getRoot().getFirstChild()?.getType()).toBe('paragraph');
    });
    expect(again).toBe(markdown);
  });
});
