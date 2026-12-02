// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  indent,
  isInFencedCode,
  makeLink,
  onEnter,
  outdent,
  pasteOverSelection,
  toggleCheckbox,
  wrapSelection,
} from './textTransforms';
import type { TextEdit, TextState } from './textTransforms';

// Test notation: "|" is the caret, "‹" and "›" mark a selection.
function parse(src: string): TextState {
  if (src.includes('|')) {
    const i = src.indexOf('|');
    return { value: src.replace('|', ''), selStart: i, selEnd: i };
  }
  const a = src.indexOf('‹');
  const b = src.indexOf('›') - 1;
  return { value: src.replace('‹', '').replace('›', ''), selStart: a, selEnd: b };
}

function show(state: TextState, edit: TextEdit | null): string {
  if (!edit) return 'null';
  const value = state.value.slice(0, edit.from) + edit.insert + state.value.slice(edit.to);
  if (edit.selStart === edit.selEnd) {
    return value.slice(0, edit.selStart) + '|' + value.slice(edit.selStart);
  }
  return (
    value.slice(0, edit.selStart) + '‹' + value.slice(edit.selStart, edit.selEnd) + '›' + value.slice(edit.selEnd)
  );
}

const run = (src: string, fn: (s: TextState) => TextEdit | null) => {
  const s = parse(src);
  return show(s, fn(s));
};

describe('indent', () => {
  it('inserts two spaces at a caret on a plain line', () => {
    expect(run('hello| world', indent)).toBe('hello  | world');
  });

  it('indents a list line and keeps the caret in place', () => {
    expect(run('- a\n- b|', indent)).toBe('- a\n  - b|');
  });

  it('nests an ordered item under the previous marker width so markdown keeps it nested', () => {
    expect(run('1. a\n2. b|', indent)).toBe('1. a\n   2. b|');
  });

  it('indents every line of a multi-line selection and keeps the selection', () => {
    expect(run('- a\n‹- b\n- c›', indent)).toBe('- a\n‹  - b\n  - c›');
  });

  it('indents the line (not replacing the text) when a range is selected inside one line', () => {
    expect(run('x ‹foo› y', indent)).toBe('  x ‹foo› y');
  });

  it('does not touch a trailing line the selection only reaches at column 0', () => {
    expect(run('‹a\n›b', indent)).toBe('‹  a\n›b');
  });

  it('skips blank lines inside a selection', () => {
    expect(run('‹a\n\nb›', indent)).toBe('‹  a\n\n  b›');
  });

  it('nests a checkbox item under a bullet sibling', () => {
    expect(run('- a\n- [ ] b|', indent)).toBe('- a\n  - [ ] b|');
  });
});

describe('outdent', () => {
  it('removes one nesting level from a list line', () => {
    expect(run('- a\n  - b|', outdent)).toBe('- a\n- b|');
  });

  it('returns null when there is nothing to remove', () => {
    expect(run('- a|', outdent)).toBe('null');
    expect(run('plain|', outdent)).toBe('null');
  });

  it('outdents an ordered child back to the parent indent', () => {
    expect(run('1. a\n   2. b|', outdent)).toBe('1. a\n2. b|');
  });

  it('removes at most two spaces from a plain line', () => {
    expect(run('      deep|', outdent)).toBe('    deep|');
  });

  it('removes a leading tab', () => {
    expect(run('\tcode|', outdent)).toBe('code|');
  });

  it('shifts a multi-line selection by the first line delta', () => {
    expect(run('- a\n  ‹- b\n    - c›', outdent)).toBe('- a\n‹- b\n  - c›');
  });

  it('keeps the caret at the line start when the removal covers the caret column', () => {
    expect(run('  |x', outdent)).toBe('|x');
  });
});

describe('onEnter (list continuation)', () => {
  it('continues a bullet list', () => {
    expect(run('- item|', onEnter)).toBe('- item\n- |');
    expect(run('* item|', onEnter)).toBe('* item\n* |');
  });

  it('keeps nesting and numbers ordered lists', () => {
    expect(run('1. one\n  2. two|', onEnter)).toBe('1. one\n  2. two\n  3. |');
  });

  it('keeps the delimiter of "1)" lists', () => {
    expect(run('1) a|', onEnter)).toBe('1) a\n2) |');
  });

  it('starts a fresh unchecked box after a checkbox item', () => {
    expect(run('- [x] done|', onEnter)).toBe('- [x] done\n- [ ] |');
    expect(run('- [ ] todo|', onEnter)).toBe('- [ ] todo\n- [ ] |');
  });

  it('moves the text after the caret onto the new item', () => {
    expect(run('- ab|cd', onEnter)).toBe('- ab\n- |cd');
  });

  it('ends the list on an empty top-level item', () => {
    expect(run('- a\n- |', onEnter)).toBe('- a\n|');
    expect(run('- [ ] |', onEnter)).toBe('|');
  });

  it('outdents an empty nested item first', () => {
    expect(run('- a\n  - |', onEnter)).toBe('- a\n- |');
  });

  it('leaves Enter alone inside the marker, on plain lines and with a selection', () => {
    expect(run('-| item', onEnter)).toBe('null');
    expect(run('plain|', onEnter)).toBe('null');
    expect(run('- ‹it›em', onEnter)).toBe('null');
  });

  it('keeps indentation on an indented plain line', () => {
    expect(run('    code|', onEnter)).toBe('    code\n    |');
  });

  it('does not continue lists inside a fenced code block', () => {
    expect(run('```\n- not a list|\n```', onEnter)).toBe('null');
    expect(run('```\n  - indented|\n```', onEnter)).toBe('```\n  - indented\n  |\n```');
  });
});

describe('isInFencedCode', () => {
  it('is true only between an opening and closing fence', () => {
    const v = 'a\n```\ncode\n```\nb';
    expect(isInFencedCode(v, v.indexOf('code'))).toBe(true);
    expect(isInFencedCode(v, v.indexOf('b'))).toBe(false);
    expect(isInFencedCode(v, 0)).toBe(false);
  });
});

describe('wrapSelection', () => {
  it('wraps a selection as bold and italic', () => {
    expect(run('a ‹word› b', (s) => wrapSelection(s, 'bold'))).toBe('a **‹word›** b');
    expect(run('a ‹word› b', (s) => wrapSelection(s, 'italic'))).toBe('a *‹word›* b');
  });

  it('inserts an empty pair with the caret in the middle when nothing is selected', () => {
    expect(run('a |b', (s) => wrapSelection(s, 'bold'))).toBe('a **|**b');
  });

  it('unwraps when the markers sit just outside the selection', () => {
    expect(run('a **‹word›** b', (s) => wrapSelection(s, 'bold'))).toBe('a ‹word› b');
  });

  it('unwraps when the markers are part of the selection', () => {
    expect(run('a ‹**word**› b', (s) => wrapSelection(s, 'bold'))).toBe('a ‹word› b');
  });

  it('does not mistake bold for italic', () => {
    expect(run('**‹word›**', (s) => wrapSelection(s, 'italic'))).toBe('***‹word›***');
  });
});

describe('makeLink', () => {
  it('wraps selected text and puts the caret in the url', () => {
    expect(run('see ‹docs› here', makeLink)).toBe('see [docs](|) here');
  });

  it('uses a selected url as the target', () => {
    expect(run('‹https://example.com›', makeLink)).toBe('[‹link›](https://example.com)');
  });

  it('inserts an empty link with the caret in the label', () => {
    expect(run('x|', makeLink)).toBe('x[|]()');
  });
});

describe('pasteOverSelection', () => {
  it('turns selected text plus a pasted url into a markdown link', () => {
    const s = parse('open ‹the site› now');
    expect(show(s, pasteOverSelection(s, ' https://example.com/a?b=1 '))).toBe(
      'open [the site](https://example.com/a?b=1)| now',
    );
  });

  it('ignores non-url text, an empty selection and multi-line selections', () => {
    expect(pasteOverSelection(parse('‹x›'), 'not a url')).toBeNull();
    expect(pasteOverSelection(parse('x|'), 'https://example.com')).toBeNull();
    expect(pasteOverSelection(parse('‹a\nb›'), 'https://example.com')).toBeNull();
    expect(pasteOverSelection(parse('‹x›'), 'https://a.com https://b.com')).toBeNull();
  });
});

describe('toggleCheckbox', () => {
  it('cycles plain -> unchecked -> checked -> unchecked', () => {
    expect(run('task|', toggleCheckbox)).toBe('- [ ] task|');
    expect(run('- task|', toggleCheckbox)).toBe('- [ ] task|');
    expect(run('- [ ] task|', toggleCheckbox)).toBe('- [x] task|');
    expect(run('- [x] task|', toggleCheckbox)).toBe('- [ ] task|');
  });

  it('applies the first line decision to every selected line', () => {
    expect(run('‹- [ ] a\n- [x] b›', toggleCheckbox)).toBe('‹- [x] a\n- [x] b›');
  });
});
