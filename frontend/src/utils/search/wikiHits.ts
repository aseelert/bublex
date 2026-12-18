/** Pure helpers for the wiki pages shown on the Search page. */
import type { WikiSearchHit } from '../../services/api/personal-sources.api';

/** How many wiki pages show before "Show all". */
export const WIKI_HITS_SHOWN = 3;

/** Why a wiki page is in the list, in the user's words (same wording and colours as for notes). */
export function wikiMatchLabel(hit: Pick<WikiSearchHit, 'match' | 'score'>): { text: string; tone: 'keyword' | 'meaning'; title: string } | null {
  switch (hit.match) {
    case 'title':
      return { text: 'Title', tone: 'keyword', title: 'Your words are in the title of the page' };
    case 'words':
      return { text: 'Words', tone: 'keyword', title: 'The page contains your words' };
    case 'some_words':
      return { text: 'Some words', tone: 'keyword', title: 'The page contains some of your words; no page contains all of them' };
    case 'meaning':
      return { text: `Meaning${hit.score != null ? ` ${Math.round(hit.score * 100)}%` : ''}`, tone: 'meaning', title: 'Close in meaning, without your exact words' };
    default:
      return null;
  }
}

/** The words of a query to mark in a title or passage (two letters and more, each once). */
export function wikiTerms(query: string): string[] {
  return Array.from(new Set(query.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1)));
}

/** "3 pages", "1 page". */
export function pagesLabel(count: number): string {
  return `${count} ${count === 1 ? 'page' : 'pages'}`;
}
