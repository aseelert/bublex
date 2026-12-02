/**
 * Helpers for the source citations under an AI chat answer (BL-021).
 */

export interface ChatCitation {
  note_id: number;
  title: string;
  account_id: number;
  account_name?: string | null;
  /** ISO date (YYYY-MM-DD) the note was created. */
  date?: string | null;
  /** Sensitive notes are cited by title only: no snippet. */
  is_sensitive?: boolean;
  snippet?: string | null;
}

/** Workspace URL that opens the cited note (MainPage follows `?note=`). */
export function citationHref(citation: Pick<ChatCitation, 'note_id' | 'account_id'>): string {
  return `/?account=${citation.account_id}&note=${citation.note_id}`;
}

/**
 * The answer text ends with a plain `##### Sources` list of titles. When structured citations are
 * shown instead, drop that section (up to the next heading) so the sources are not listed twice.
 */
export function stripSourcesSection(markdown: string): string {
  const lines = markdown.split('\n');
  const kept: string[] = [];
  let skipping = false;
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^#{1,6}\s*sources\s*$/i.test(trimmed)) {
      skipping = true;
      continue;
    }
    if (skipping && trimmed.startsWith('#')) skipping = false;
    if (!skipping) kept.push(line);
  }
  return kept.join('\n').trim();
}

/** Second line of a citation chip: account and date, e.g. "Acme · 2026-03-02". */
export function citationMeta(citation: ChatCitation, showAccount: boolean): string {
  return [showAccount ? citation.account_name : null, citation.date].filter(Boolean).join(' · ');
}

/** Hover text: the matched passage, but never for a sensitive note. */
export function citationTooltip(citation: ChatCitation): string {
  if (citation.is_sensitive) return `${citation.title} (sensitive note)`;
  return citation.snippet ? `${citation.title}\n${citation.snippet}` : citation.title;
}
