/**
 * Note PDF blocks
 * ===============
 *
 * Pure part of the "Export as PDF" feature of a note (More menu). Turns the note, its activities
 * and its links into a flat list of blocks that notePdf.ts draws with jsPDF. No DOM, no jsPDF,
 * so it is unit tested.
 *
 * Privacy: a sensitive note exports its title and metadata only, never its text, unless the user
 * has revealed it in this session (`revealed`), same rule as the screen.
 *
 * The note text is Markdown. Only what reads well on paper is kept: headings, paragraphs, lists,
 * block quotes, code, tables and rules. Inline formatting (bold, links, images, html) is reduced
 * to its text; an image becomes "[image]".
 */

export type Block =
  | { type: 'title'; text: string }
  | { type: 'meta'; rows: [string, string][] }
  | { type: 'heading'; level: 1 | 2 | 3; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; items: { text: string; depth: number; marker: string }[] }
  | { type: 'quote'; text: string }
  | { type: 'code'; text: string }
  | { type: 'table'; rows: string[][] }
  | { type: 'rule' }
  | { type: 'section'; text: string }
  | { type: 'note'; text: string };

export interface PdfNoteInput {
  title: string;
  content?: string;
  accountName?: string;
  meetingType?: string;
  createdAt?: string;
  updatedAt?: string;
  tags?: string[];
  people?: string[];
  customers?: string[];
  isSensitive?: boolean;
  revealed?: boolean;
  activities?: { title: string; status: string; dueDate?: string; owners?: string[] }[];
  links?: { relation: string; title: string }[];
}

/** Inline Markdown to plain text. */
export function stripInline(text: string): string {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[image]')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/(\*\*|__)(.*?)\1/g, '$2')
    .replace(/(\*|_)(.*?)\1/g, '$2')
    .replace(/~~(.*?)~~/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!"'|>~])/g, '$1')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

const isTableSeparator = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const splitRow = (line: string) =>
  line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => stripInline(cell));

/** Markdown to blocks. */
export function markdownToBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length > 0) {
      const text = stripInline(paragraph.join(' '));
      if (text) blocks.push({ type: 'paragraph', text });
      paragraph = [];
    }
  };
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
      i += 1;
      blocks.push({ type: 'code', text: code.join('\n') });
      continue;
    }
    if (line.trim() === '') {
      flush();
      i += 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const level = Math.min(heading[1].length, 3) as 1 | 2 | 3;
      blocks.push({ type: 'heading', level, text: stripInline(heading[2]) });
      i += 1;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      blocks.push({ type: 'rule' });
      i += 1;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      flush();
      const rows = [splitRow(line)];
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim() !== '') rows.push(splitRow(lines[i++]));
      blocks.push({ type: 'table', rows });
      continue;
    }
    if (/^\s*>/.test(line)) {
      flush();
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
      blocks.push({ type: 'quote', text: stripInline(quote.join(' ')) });
      continue;
    }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(line)) {
      flush();
      const items: { text: string; depth: number; marker: string }[] = [];
      while (i < lines.length && /^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(lines[i]) as RegExpExecArray;
        const task = /^\[( |x|X)\]\s+(.*)$/.exec(m[3]);
        items.push({
          depth: Math.min(Math.floor(m[1].replace(/\t/g, '  ').length / 2), 4),
          marker: /\d/.test(m[2]) ? m[2] : task ? (task[1] === ' ' ? '[ ]' : '[x]') : '•',
          text: stripInline(task ? task[2] : m[3]),
        });
        i += 1;
      }
      blocks.push({ type: 'list', items });
      continue;
    }
    paragraph.push(line.trim());
    i += 1;
  }
  flush();
  return blocks;
}

const typeLabel = (t?: string) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');
const dateLabel = (v?: string) => (v ? v.slice(0, 10) : '');
const statusLabel = (s: string) => s.replace('_', ' ').replace(/^\w/, (c) => c.toUpperCase());

/** The whole document as blocks. */
export function buildNoteBlocks(input: PdfNoteInput): Block[] {
  const blocks: Block[] = [{ type: 'title', text: input.title || 'Untitled note' }];
  const rows: [string, string][] = [];
  const add = (label: string, value?: string) => value && rows.push([label, value]);
  add('Account', input.accountName);
  add('Type', typeLabel(input.meetingType));
  add('Created', dateLabel(input.createdAt));
  add('Updated', dateLabel(input.updatedAt));
  add('People', input.people?.join(', '));
  add('Customer contacts', input.customers?.join(', '));
  add('Tags', input.tags?.join(', '));
  if (rows.length > 0) blocks.push({ type: 'meta', rows });

  const hidden = !!input.isSensitive && !input.revealed;
  if (hidden) {
    blocks.push({ type: 'note', text: 'This note is marked sensitive. Its text is not included in this PDF. Reveal it in the app first to export the text.' });
  } else if (input.content && input.content.trim()) {
    blocks.push(...markdownToBlocks(input.content));
  }

  if (input.activities && input.activities.length > 0) {
    blocks.push({ type: 'section', text: 'Activities' });
    blocks.push({
      type: 'table',
      rows: [
        ['Activity', 'Status', 'Due', 'Owners'],
        ...input.activities.map((a) => [a.title, statusLabel(a.status), dateLabel(a.dueDate), (a.owners ?? []).join(', ')]),
      ],
    });
  }
  if (input.links && input.links.length > 0) {
    blocks.push({ type: 'section', text: 'Linked notes' });
    blocks.push({ type: 'list', items: input.links.map((l) => ({ depth: 0, marker: '•', text: `${l.relation}: ${l.title}` })) });
  }
  return blocks;
}

/** A safe file name: letters, digits, dash and underscore, at most 80 characters. */
export function pdfFileName(title: string, noteId: number): string {
  const base = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || 'note'}-${noteId}.pdf`;
}

const REPLACEMENTS: Record<string, string> = {
  '→': '->', '←': '<-', '↔': '<->', '⇒': '=>', '…': '...', '–': '-', '—': '-', '‘': "'", '’': "'", '“': '"', '”': '"',
  '•': '*', '✓': 'x', '✔': 'x', '✅': '[x]', '❌': '[ ]', '⚠': '(!)', '≥': '>=', '≤': '<=', '≠': '!=', '×': 'x', '€': 'EUR',
};

/**
 * jsPDF's built-in fonts cover Latin-1 only (German umlauts are fine). Common symbols are
 * written out, anything else outside Latin-1 (emoji, other scripts) is dropped.
 */
export function pdfSafe(text: string): string {
  let out = '';
  for (const ch of text.normalize('NFC')) {
    if (REPLACEMENTS[ch] !== undefined) out += REPLACEMENTS[ch];
    else if (ch === '\n' || ch === '\t' || (ch >= ' ' && ch <= '~') || (ch >= ' ' && ch <= 'ÿ')) out += ch;
    else if (/[\u200b-\u200f\ufe0f]/.test(ch)) continue;
    else out += '';
  }
  return out.replace(/ {2,}/g, ' ').trim();
}
