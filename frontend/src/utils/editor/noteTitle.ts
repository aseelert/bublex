/**
 * Note title limit of the editor: 200 characters (the API accepts up to 500, so older and imported
 * titles stay valid; they are only shortened when the user edits them in the editor).
 */
export const NOTE_TITLE_MAX = 200;
/** The counter turns into a warning from this length on. */
export const NOTE_TITLE_WARN_AT = 180;

/** Cut a title to the editor limit (used for typing, pasting and for a restored draft). */
export function clampTitle(title: string, max: number = NOTE_TITLE_MAX): string {
  return title.length > max ? title.slice(0, max) : title;
}

export type TitleCounterState = 'ok' | 'warn' | 'full';

export function titleCounterState(length: number, max: number = NOTE_TITLE_MAX): TitleCounterState {
  if (length >= max) return 'full';
  return length >= Math.min(NOTE_TITLE_WARN_AT, max) ? 'warn' : 'ok';
}

/** Shorten for a one-line display (breadcrumbs, toasts): at most `max` characters including the ellipsis. */
export function ellipsize(text: string, max: number): string {
  if (max <= 1) return text.slice(0, max);
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
