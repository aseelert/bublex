import type { WikiPageRef } from '../../services/api';

/** What a wiki page is, for the filter chips and the icon of a row. */
export type WikiKind = 'account' | 'person' | 'play' | 'actions' | 'other';

export const KIND_LABEL: Record<WikiKind, string> = {
  account: 'Accounts', person: 'People', play: 'Plays', actions: 'Next actions', other: 'Other',
};
export const KIND_ORDER: WikiKind[] = ['account', 'person', 'play', 'actions', 'other'];

const ACCOUNT_TYPES = ['account', 'customer', 'client', 'company', 'accounts', 'customers', 'clients', 'companies', 'kunden'];
const PERSON_TYPES = ['person', 'contact', 'people', 'contacts'];

const norm = (s: string) => s.toLowerCase().replace(/[\s_]+/g, '-');

/** The kind of a page from its slug and frontmatter type (same rules as the backend: acct-/person- names, type, folder). */
export function classifyPage(p: WikiPageRef): WikiKind {
  const type = p.type.toLowerCase();
  const slug = norm(p.slug);
  if (slug.endsWith('next-actions') || norm(p.title) === 'next-actions') return 'actions';
  if (type === 'play' || type === 'plays' || slug.startsWith('play-')) return 'play';
  if (slug.startsWith('acct-') || ACCOUNT_TYPES.includes(type)) return 'account';
  if (slug.startsWith('person-') || PERSON_TYPES.includes(type)) return 'person';
  return 'other';
}

export function countByKind(pages: WikiPageRef[]): Record<WikiKind, number> {
  const out: Record<WikiKind, number> = { account: 0, person: 0, play: 0, actions: 0, other: 0 };
  for (const p of pages) out[classifyPage(p)] += 1;
  return out;
}

/** By title, the last changed first, or as given (search hits come best first). */
export type WikiSort = 'title' | 'recent' | 'given';

/** Pages of one kind (null = all) in the chosen order. */
export function filterByKind<T extends WikiPageRef>(pages: T[], kind: WikiKind | null, sort: WikiSort = 'title'): T[] {
  const rows = pages.filter((p) => !kind || classifyPage(p) === kind);
  if (sort === 'given') return rows;
  const byTitle = (a: T, b: T) => a.title.localeCompare(b.title);
  return rows.sort(sort === 'title' ? byTitle : (a, b) => (b.modified ?? '').localeCompare(a.modified ?? '') || byTitle(a, b));
}

export interface TocEntry { level: number; text: string }

const stripMd = (s: string) => s.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`]/g, '').trim();

/** Headings (levels 2 to 4) of a markdown page, outside code fences. The page title (level 1) is not listed. */
export function extractToc(markdown: string): TocEntry[] {
  const out: TocEntry[] = [];
  let fence = false;
  for (const line of markdown.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const m = /^(#{2,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) out.push({ level: m[1].length, text: stripMd(m[2]) });
  }
  return out;
}

/** A table of contents is worth showing for pages with at least this many headings. */
export const TOC_MIN = 3;

export interface PlayGroup { title: string; people: string[]; actions: string[]; notes: string[] }
export interface ParsedPlay { intro: string; groups: PlayGroup[] }

const ACTION = /^(?:\*\*)?action:?(?:\*\*)?:?\s*(.+)$/i;

/**
 * A play page as cards: every heading starts a group; list items starting with "Action:" are the checklist,
 * other list items are the people (wiki links are shown as their label), other text is a note.
 */
export function parsePlay(markdown: string): ParsedPlay {
  const intro: string[] = [];
  const groups: PlayGroup[] = [];
  let cur: PlayGroup | null = null;
  for (const raw of markdown.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const h = /^(#{1,4})\s+(.+)$/.exec(line);
    if (h) {
      cur = { title: stripMd(h[2]), people: [], actions: [], notes: [] };
      groups.push(cur);
      continue;
    }
    const li = /^(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
    if (!cur) { intro.push(stripMd(line)); continue; }
    if (li) {
      const a = ACTION.exec(li[1]);
      if (a) cur.actions.push(stripMd(a[1]));
      else cur.people.push(stripMd(li[1]));
    } else {
      const a = ACTION.exec(line);
      if (a) cur.actions.push(stripMd(a[1]));
      else cur.notes.push(stripMd(line));
    }
  }
  return { intro: intro.join(' '), groups: groups.filter((g) => g.people.length || g.actions.length || g.notes.length) };
}

/** Numbered items of a next-actions page (markdown links are plain text, the numbers are dropped). */
export function parseChecklist(markdown: string): string[] {
  return markdown.split('\n')
    .map((l) => /^\s*(?:\d+\.|[-*+])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(l)?.[1])
    .filter((t): t is string => !!t)
    .map(stripMd);
}

/** The page without its first "# Title" line when that repeats the title shown in the reader header. */
export function stripLeadingTitle(markdown: string, title: string): string {
  const m = /^\s*#\s+(.+?)\s*(?:\n|$)/.exec(markdown);
  return m && stripMd(m[1]).toLowerCase() === title.trim().toLowerCase() ? markdown.slice(m[0].length).replace(/^\s+/, '') : markdown;
}
