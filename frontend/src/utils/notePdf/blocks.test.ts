import { describe, expect, it } from 'vitest';
import { buildNoteBlocks, markdownToBlocks, pdfFileName, pdfSafe, stripInline } from './blocks';

describe('stripInline', () => {
  it('reduces inline markdown to text', () => {
    expect(stripInline('**bold** and [a link](http://x.y) and `code`')).toBe('bold and a link and code');
    expect(stripInline('![Pasted image](/api/images/abc)')).toBe('[image]');
    expect(stripInline('a<br>b &amp; c')).toBe('a\nb & c');
    expect(stripInline('\\"quoted\\" and 1\\. item')).toBe('"quoted" and 1. item');
  });
});

describe('markdownToBlocks', () => {
  it('reads headings, paragraphs, lists, quotes, code, rules and tables', () => {
    const md = [
      '# Title', '', 'First line', 'second line', '', '- one', '  - nested', '1. numbered', '- [x] done', '',
      '> quoted', '', '```', 'a = 1', '```', '', '---', '', '| A | B |', '|---|---|', '| 1 | 2 |',
    ].join('\n');
    const blocks = markdownToBlocks(md);
    expect(blocks[0]).toEqual({ type: 'heading', level: 1, text: 'Title' });
    expect(blocks[1]).toEqual({ type: 'paragraph', text: 'First line second line' });
    const list = blocks[2];
    expect(list.type === 'list' && list.items.map((i) => [i.depth, i.marker, i.text])).toEqual([
      [0, '•', 'one'], [1, '•', 'nested'], [0, '1.', 'numbered'], [0, '[x]', 'done'],
    ]);
    expect(blocks[3]).toEqual({ type: 'quote', text: 'quoted' });
    expect(blocks[4]).toEqual({ type: 'code', text: 'a = 1' });
    expect(blocks[5]).toEqual({ type: 'rule' });
    expect(blocks[6]).toEqual({ type: 'table', rows: [['A', 'B'], ['1', '2']] });
  });
  it('caps heading levels at 3 and ignores empty input', () => {
    expect(markdownToBlocks('###### deep')[0]).toEqual({ type: 'heading', level: 3, text: 'deep' });
    expect(markdownToBlocks('')).toEqual([]);
  });
});

describe('buildNoteBlocks', () => {
  const base = { title: 'Weekly', content: 'Hello', accountName: 'BLUEFIELD ENERGY', meetingType: 'customer', createdAt: '2026-10-07T16:06:11', tags: ['a', 'b'] };
  it('starts with the title and metadata, then the text', () => {
    const blocks = buildNoteBlocks(base);
    expect(blocks[0]).toEqual({ type: 'title', text: 'Weekly' });
    expect(blocks[1]).toMatchObject({ type: 'meta', rows: [['Account', 'BLUEFIELD ENERGY'], ['Type', 'Customer'], ['Created', '2026-10-07'], ['Tags', 'a, b']] });
    expect(blocks[2]).toEqual({ type: 'paragraph', text: 'Hello' });
  });
  it('never includes the text of a sensitive note that is not revealed', () => {
    const blocks = buildNoteBlocks({ ...base, content: 'SECRET', isSensitive: true });
    expect(JSON.stringify(blocks)).not.toContain('SECRET');
    expect(blocks.some((b) => b.type === 'note')).toBe(true);
    expect(JSON.stringify(buildNoteBlocks({ ...base, content: 'SECRET', isSensitive: true, revealed: true }))).toContain('SECRET');
  });
  it('appends activities and linked notes', () => {
    const blocks = buildNoteBlocks({
      ...base,
      activities: [{ title: 'Demo', status: 'in_progress', dueDate: '2026-10-30', owners: ['Alex'] }],
      links: [{ relation: 'Followed by', title: 'Next' }],
    });
    const table = blocks.find((b) => b.type === 'table');
    expect(table && table.type === 'table' && table.rows[1]).toEqual(['Demo', 'In progress', '2026-10-30', 'Alex']);
    expect(blocks.filter((b) => b.type === 'section').map((b) => (b as { text: string }).text)).toEqual(['Activities', 'Linked notes']);
  });
});

describe('pdfFileName', () => {
  it('makes a safe file name', () => {
    expect(pdfFileName('Bluefield Energy Defence — Kundenmeeting 28.10.: Retro / IKC', 127)).toBe('Bluefield-Energy-Defence-Kundenmeeting-28-10-Retro-IKC-127.pdf');
    expect(pdfFileName('äöü', 5)).toBe('aou-5.pdf');
    expect(pdfFileName('***', 9)).toBe('note-9.pdf');
  });
});

describe('pdfSafe', () => {
  it('keeps umlauts, writes out common symbols and drops emoji', () => {
    expect(pdfSafe('Größe → WXD — “ok” ✅ 🚀 done')).toBe('Größe -> WXD - "ok" [x] done');
  });
});
