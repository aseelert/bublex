/**
 * The one-line preview of a note in lists: plain text without Markdown.
 * The editor writes `\*` for a typed `*`; such an escaped character is text and stays, only its backslash goes.
 */
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|>~<])/g;
// An escaped character is kept out of reach of the rules below (private use area) and put back at the end.
const PARKED = 0xe000;

export function plainNoteText(content: string): string {
  return content
    .replace(ESCAPED, (_, c: string) => String.fromCharCode(PARKED + c.charCodeAt(0)))
    .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$/gm, ' ') // table rules
    .replace(/\|/g, ' ')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/\*\*|__/g, '')
    .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,;:!?]|$)/g, '$1$2')
    .replace(/<[^>]*>/g, '')
    .replace(/#{1,6}\s/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^[-*+]\s/gm, '')
    .replace(/^\d+\.\s/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\ue000-\ue07f]/g, (c) => String.fromCharCode(c.charCodeAt(0) - PARKED));
}

/** Shortened to `max` characters, at a word when one ends near the cut. */
export function notePreview(content: string, max = 100): string {
  const text = plainNoteText(content);
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${space > max * 0.8 ? cut.slice(0, space) : cut}...`;
}
