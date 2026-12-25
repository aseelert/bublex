import { describe, expect, it } from 'vitest';
import { notePreview, plainNoteText } from './notePreview';

describe('note preview', () => {
  it('shows an escaped character without its backslash', () => {
    expect(plainNoteText('Price is 5 \\* 3 and file\\_name \\[draft\\]')).toBe('Price is 5 * 3 and file_name [draft]');
    expect(plainNoteText('\\*\\*not bold\\*\\*')).toBe('**not bold**');
    expect(plainNoteText('\\# no heading')).toBe('# no heading');
  });
  it('still removes real Markdown', () => {
    expect(plainNoteText('# Title\n\n- **Bold** and *soft* [link](https://example.com)\n1. `code`')).toBe('Title Bold and soft link code');
    expect(plainNoteText('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe('A B 1 2');
  });
  it('keeps a backslash that escapes nothing', () => {
    expect(plainNoteText('C:\\temp')).toBe('C:\\temp');
  });
  it('cuts at a word', () => {
    expect(notePreview('one two three four', 15)).toBe('one two three...');
    expect(notePreview('short')).toBe('short');
  });
});
