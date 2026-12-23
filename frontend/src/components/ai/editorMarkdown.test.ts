import { CodeHighlightNode, CodeNode } from '@lexical/code';
import { LinkNode } from '@lexical/link';
import { ListItemNode, ListNode } from '@lexical/list';
import { HeadingNode, QuoteNode } from '@lexical/rich-text';
import { TableCellNode, TableNode, TableRowNode } from '@lexical/table';
import { createEditor } from 'lexical';
import { describe, expect, it } from 'vitest';
import { $exportMarkdown, $importMarkdown } from './editorMarkdown';

/** What the note's text is after it was opened in the editor and saved with an edit. */
function saved(markdown: string): string {
  const editor = createEditor({
    nodes: [HeadingNode, QuoteNode, ListNode, ListItemNode, CodeNode, CodeHighlightNode, LinkNode, TableNode, TableRowNode, TableCellNode],
    onError: (error) => { throw error; },
  });
  editor.update(() => $importMarkdown(markdown), { discrete: true });
  return editor.getEditorState().read(() => $exportMarkdown());
}

describe('web addresses in a note (#184)', () => {
  it.each([
    'https://example.com/team_folder/plan_v2.pdf',
    'See https://example.com/a_b_c/__init__.py and www.example.com/x_y for details.',
    'https://example.com/_x_/y*z*/~~old~~/page',
    'https://en.example.org/wiki/Foo_(bar)',
    'Mail alex_morgan@example.com today',
    '**https://example.com/a_b**',
    '- https://example.com/a_b_c\n- **bold** text',
    '[plan](https://example.com/team_folder/plan_v2.pdf)',
    '[https://example.com/plan](https://example.com/plan)',
    '`https://example.com/a_b_c`',
    '```\nhttps://example.com/a_b_c\n```',
    '| Link |\n| --- |\n| https://example.com/a_b_c |',
  ])('keeps %j', (markdown) => {
    expect(saved(markdown)).toBe(markdown);
  });

  it('repairs an address that an older version saved with backslashes', () => {
    expect(saved('https://example.com/team\\_folder/plan\\_v2.pdf')).toBe('https://example.com/team_folder/plan_v2.pdf');
  });

  it('still reads formatting next to an address', () => {
    expect(saved('*see* https://example.com/a_b and **this**')).toBe('*see* https://example.com/a_b and **this**');
  });
});

describe('nested lists (#185)', () => {
  it.each([
    ['2 spaces', '- A\n  - B\n    - C\n- D', '- A\n    - B\n        - C\n- D'],
    ['3 spaces', '1. A\n   - b\n   - c\n2. D', '1. A\n    - b\n    - c\n2. D'],
    ['3 spaces, numbered', '1. A\n   1. b\n2. C', '1. A\n    1. b\n2. C'],
    ['tabs', '- A\n\t- B\n\t\t- C', '- A\n    - B\n        - C'],
    ['4 spaces', '- A\n    - B\n        - C\n- D', '- A\n    - B\n        - C\n- D'],
    ['4 spaces, mixed', '1. A\n    - b\n2. C', '1. A\n    - b\n2. C'],
    ['4 spaces, below a wide number', '100. A\n    - b\n101. C', '100. A\n    - b\n101. C'],
    ['two levels at once', '- A\n        - C\n            - D', '- A\n        - C\n            - D'],
    ['checklist', '- [ ] A\n  - [x] B\n- [ ] C', '- [ ] A\n    - [x] B\n- [ ] C'],
  ])('keeps the levels of a list indented by %s', (_name, markdown, expected) => {
    expect(saved(markdown)).toBe(expected);
    expect(saved(expected)).toBe(expected);
  });

  it('leaves code alone', () => {
    const markdown = '```\n- a\n  - b\n```';
    expect(saved(markdown)).toBe(markdown);
  });

  it('does not nest a new list below a paragraph', () => {
    expect(saved('- A\n\nText\n\n- B')).toBe('- A\n\nText\n\n- B');
  });
});

describe('table alignment (#185)', () => {
  it('keeps left, centred and right columns', () => {
    const markdown = '| Name | Mid | Amount | Plain |\n| :--- | :---: | ---: | --- |\n| Acme Retail | x | 12 | y |';
    expect(saved(markdown)).toBe(markdown);
  });
});
