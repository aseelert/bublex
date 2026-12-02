/**
 * Search result text: safe HTML with the matched words marked.
 *
 * - `escapeHtml` first, so note text can never inject markup into the result list.
 * - `**bold**` stays bold, product names become pills, DD.MM.YYYY dates are highlighted.
 * - `markTerms` wraps the matched query words in <mark>, only in text (never inside a tag).
 * - `searchDate` shows an ISO date or timestamp as DD.MM.YYYY (local day).
 */
import { highlightDates, highlightProductNames, type ProductHighlight } from '../formatting';

export function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Wrap every term (case-insensitive) in <mark>, in the text parts of `html` only. */
export function markTerms(html: string, terms: string[]): string {
  const words = [...new Set(terms.map((t) => t.trim()).filter((t) => t.length >= 2))].sort((a, b) => b.length - a.length);
  if (!html || words.length === 0) return html;
  const pattern = new RegExp(`(${words.map((w) => escapeRegex(escapeHtml(w))).join('|')})`, 'gi');
  return html
    .split(/(<[^>]+>)/g)
    .map((part) => (part.startsWith('<') ? part : part.replace(pattern, '<mark>$1</mark>')))
    .join('');
}

/** Note text (snippet or title) as safe HTML: escaped, bold kept, products, dates and matched words marked. */
export function searchTextHtml(text: string, terms: string[], products: ProductHighlight[] = []): string {
  let html = escapeHtml(text || '');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/__(.+?)__/g, '<strong>$1</strong>');
  html = html.replace(/\*\*|__/g, ''); // a bold marker cut off by the snippet
  html = highlightProductNames(html, products);
  html = highlightDates(html);
  return markTerms(html, terms);
}

/** ISO date or timestamp as DD.MM.YYYY ('' when missing or invalid). */
export function searchDate(value?: string | null): string {
  if (!value) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}`;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}
