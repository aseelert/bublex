import { describe, expect, it } from 'vitest';
import { isTaskLine, setTaskChecked } from './taskLines';

describe('setTaskChecked', () => {
  it('changes only the box of the given line, also with duplicate lines', () => {
    const text = '- [ ] Call Priya\n- [ ] Call Priya\n  * [X] nested [ ] text\n> 1. [ ] quoted\r\n';
    expect(setTaskChecked(text, 2, true)).toBe('- [ ] Call Priya\n- [x] Call Priya\n  * [X] nested [ ] text\n> 1. [ ] quoted\r\n');
    expect(setTaskChecked(text, 3, false)).toBe('- [ ] Call Priya\n- [ ] Call Priya\n  * [ ] nested [ ] text\n> 1. [ ] quoted\r\n');
    expect(setTaskChecked(text, 4, true)).toContain('> 1. [x] quoted\r\n');
  });

  it('counts lines like the Markdown parser and keeps every line break', () => {
    const text = 'a\r- [ ] one\r\n- [ ] two\n- [ ] three';
    expect(setTaskChecked(text, 2, true)).toBe('a\r- [x] one\r\n- [ ] two\n- [ ] three');
    expect(setTaskChecked(text, 4, true)).toBe('a\r- [ ] one\r\n- [ ] two\n- [x] three');
  });

  it('refuses a line without a checkbox', () => {
    for (const line of ['plain [ ] text', '-[ ] no space', '- [ ]x', '- [link](a)', '']) expect(isTaskLine(line, 1)).toBe(false);
    expect(setTaskChecked('- [ ] a', 5, true)).toBeNull();
  });
});
