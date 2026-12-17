/** Pure helpers for the calendar (ICS) links shown in the app. */

export const activityIcsUrl = (activityId: number): string => `/api/calendar/activities/${activityId}.ics`;
export const noteIcsUrl = (noteId: number): string => `/api/calendar/notes/${noteId}.ics`;

export interface FeedFilters {
  accountId?: number | null;
  personId?: number | null;
  /** Several people: the feed lists activities of ANY of them. */
  personIds?: number[];
  customerId?: number | null;
  overdueOnly?: boolean;
  timezone?: string;
  /**
   * The feed token (`feed_token` of /api/calendar/info). Set when a login protects Bublex: a calendar
   * app cannot log in, so the subscription address carries this token instead.
   */
  token?: string | null;
}

/** Query string for /api/calendar/feed.ics (empty filters are left out). */
export function feedQuery(filters: FeedFilters = {}): string {
  const params = new URLSearchParams();
  if (filters.accountId) params.set('account_id', String(filters.accountId));
  if (filters.personId) params.set('person_id', String(filters.personId));
  if (filters.personIds && filters.personIds.length > 0) params.set('person_ids', filters.personIds.join(','));
  if (filters.customerId) params.set('customer_id', String(filters.customerId));
  if (filters.overdueOnly) params.set('overdue', 'true');
  if (filters.timezone?.trim()) params.set('tz', filters.timezone.trim());
  if (filters.token?.trim()) params.set('token', filters.token.trim());
  // Keep the commas of person_ids readable in the link a calendar app stores.
  const query = params.toString().replace(/%2C/g, ',');
  return query ? `?${query}` : '';
}

/** The feed URL for the given base ("http://localhost:8000/api/calendar/feed.ics" from /api/calendar/info) and filters. */
export const feedUrl = (baseFeedUrl: string, filters: FeedFilters = {}): string => `${baseFeedUrl}${feedQuery(filters)}`;

/** webcal:// variant that makes Apple Calendar (and Outlook on Mac) offer to subscribe. */
export const toWebcal = (url: string): string => url.replace(/^https?:\/\//i, 'webcal://');

/** True when the link points at this computer (localhost / 127.0.0.1 / ::1): cloud calendars cannot reach it. */
export function isLocalUrl(url: string): boolean {
  try {
    const host = new URL(url.replace(/^webcal:/i, 'http:')).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}
