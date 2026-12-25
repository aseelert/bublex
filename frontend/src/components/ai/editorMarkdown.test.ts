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
    'https://example.com/_x_/y*z/page',
    'https://en.example.org/wiki/Foo_(bar)',
    'Mail alex_morgan@example.com today',
    '**https://example.com/a_b**',
    '- https://example.com/a_b_c\n- **bold** text',
    '- **https://example.com/a_b**: portal',
    '**Link: https://example.com/a**, *https://example.com/a_b*. (~~www.example.com/a_b~~)',
    '***https://example.com/a_b***.',
    '| **https://example.com/a_b**: portal |\n| --- |\n| x |',
    'https://example.com/a_b_',
    'See https://example.com/team_folder and https://example.com/team_folder/plan_v2.pdf.',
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

  it('reads italic text around an address', () => {
    expect(saved('_https://example.com/plan_. And _alex@example.com_: mail')).toBe('*https://example.com/plan*. And *alex@example.com*: mail');
  });

  it('changes nothing more on the next save', () => {
    for (const text of ['https://example.com/a_b*c*', 'https://example.com/a**: text']) {
      expect(saved(saved(text))).toBe(saved(text));
    }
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

  it.each([
    '```\n- a\n  - b\n```',
    '```npm i```\n\nText\n\n```yaml\nlist:\n  - a\n  - b:\n      - c\n```',
    '```\n~~~\n- a\n  - b\n```',
  ])('leaves code alone: %j', (markdown) => {
    expect(saved(saved(markdown))).toContain(markdown.slice(markdown.lastIndexOf('\n\n') + 1).trim());
  });

  it.each([
    ['a code block', '1. A\n\n   ```\n   x\n   ```\n\n   - b\n     - c\n2. D', '\n\n- b\n    - c\n\n2. D'],
    ['a paragraph', '- A\n  - B\n\n    para\n\n    - C', '- A\n    - B\n\n    para\n\n    - C'],
  ])('does not turn a list after %s inside an item into code', (_name, markdown, expected) => {
    expect(saved(markdown)).toContain(expected);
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

describe('numbered lists with blank lines inside other lists (#270)', () => {
  it.each([
    ['1. A\n\n   1. a\n\n   2. b\n\n2. B', '1. A\n    1. a\n    2. b\n2. B'],
    ['- A\n\n  1. a\n\n  2. b\n\n- B\n\n  1. c\n\n  2. d', '- A\n    1. a\n    2. b\n- B\n    1. c\n    2. d'],
    ['1. A\n   1. a\n      1. x\n\n      2. y\n\n   2. b\n\n2. B', '1. A\n    1. a\n        1. x\n        2. y\n    2. b\n2. B'],
    ['1. A\n\n   - a\n\n   1. b\n\n2. B', '1. A\n    - a\n    1. b\n2. B'],
  ])('keeps the numbers of %j', (markdown, expected) => {
    expect(saved(markdown)).toBe(expected);
    expect(saved(expected)).toBe(expected);
  });
});

it('reads a very long word quickly', () => {
  const word = 'a_b'.repeat(40_000);
  const start = performance.now();
  saved(word);
  expect(performance.now() - start).toBeLessThan(2000);
});
