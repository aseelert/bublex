/** Class string of the cards on the personal sources pages (PreSales Loop, Wiki, My sources). */
export const card = 'bg-surface rounded-xl shadow-sm border border-apple-gray-200';

/** Text inputs on the personal sources settings. */
export const inputClass = 'w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 bg-surface';

/** The backend's `detail` message when it sent one, else the fallback. */
export function errorText(error: unknown, fallback: string): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  // a FastAPI validation error (422) is a list: say what is wrong (e.g. too long) instead of the generic fallback
  if (Array.isArray(detail) && detail.length) {
    return detail.map((d) => (d && typeof d === 'object' && 'msg' in d ? String((d as { msg: unknown }).msg) : String(d))).join('; ');
  }
  return fallback;
}

/** HTTP 409: the backend is already running a sync, import or scheduled run. Not a failure, just "try later". */
export function isBusyConflict(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 409;
}

/** Today as YYYY-MM-DD in the user's time zone; one implementation for the whole app. */
export { localDate, localDate as localToday } from '../../utils/localDate';

/** Only http(s) links from feeds become anchors; anything else (javascript:, data:, relative) is shown as text. */
export function isHttpLink(link?: string | null): link is string {
  return !!link && /^https?:\/\//i.test(link);
}

/** A plain left click with no modifier. Cmd/Ctrl/Shift/Alt or middle clicks keep the browser's own behaviour (new tab, window). */
export function isPlainLeftClick(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/** Stable key for a news or ledger line: its link when it has one, else date and title. */
export function itemKey(item: { link?: string | null; date?: string | null; title: string }): string {
  return item.link || `${item.date ?? ''}|${item.title}`;
}


/** The app address of a wiki page. Page names often have spaces or other characters ("Kim Lee", "Q&A #2"). */
export function wikiHref(slug: string): string {
  return `/wiki/${encodeURIComponent(slug)}`;
}

/** "1 person", "3 people", "1 group", "2 groups". */
export function plural(n: number, one: string, many: string = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
