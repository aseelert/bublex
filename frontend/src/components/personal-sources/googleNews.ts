import type { NewsFeed } from '../../services/api';

/**
 * Google News feeds for accounts, in one click.
 *
 * A Google News search is a normal RSS feed: https://news.google.com/rss/search?q=<search>&hl=de&gl=DE&ceid=DE:de.
 * The search is the account's name, made friendlier: legal forms, "GmbH & Co" and the like are dropped, and a name
 * with an ampersand or a dot is quoted so Google keeps it together.
 */

const LEGAL = /\s+(group|gruppe|ag|se|gmbh(?:\s*&\s*co\.?)?(?:\s*kg)?|kg|mbh|inc\.?|ltd\.?|llc|corp\.?|plc|s\.?a\.?|n\.?v\.?|limited|automobil|einkauf|services|corp)\b\.?/gi;

/** "SUMMIT GRUPPE" -> Summit, "B & D SERVICES GMBH" -> "C & A", "N.OVA" -> "N.OVA". */
export function searchTermFor(accountName: string): string {
  let name = accountName.trim().replace(/\s+/g, ' ');
  const stripped = name.replace(LEGAL, '').replace(/\s+/g, ' ').trim();
  if (stripped.length >= 2) name = stripped;
  // all caps names read badly in a title; short ones (N.OVA, SAP, NPW, QXC) stay as written
  if (name === name.toUpperCase() && name.length > 4 && !/[.&0-9]/.test(name)) {
    name = name.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_m, sep: string, c: string) => sep + c.toUpperCase());
  }
  return /[&.]/.test(name) || /\s/.test(name) ? `"${name}"` : name;
}

export interface GoogleNewsOptions {
  /** Interface language and country of the results; German by default. */
  language?: string;
  country?: string;
}

export function googleNewsUrl(term: string, { language = 'de', country = 'DE' }: GoogleNewsOptions = {}): string {
  const q = encodeURIComponent(term).replace(/%20/g, '+');
  return `https://news.google.com/rss/search?q=${q}&hl=${language}&gl=${country}&ceid=${country}%3A${language}`;
}

export function googleNewsFeedFor(accountName: string, options?: GoogleNewsOptions): NewsFeed {
  return { name: `${accountName} – Google News`, url: googleNewsUrl(searchTermFor(accountName), options), accounts: [accountName] };
}

/** Accounts that already have a feed of their own (not counting the general feeds for "*"). */
export function accountsWithFeed(feeds: NewsFeed[]): Set<string> {
  return new Set(feeds.flatMap((f) => (f.accounts ?? []).filter((a) => a !== '*')));
}

/**
 * The Google News feeds to add for the chosen accounts. An account that already has its own feed is skipped (it would
 * only add duplicates), and the same account is added once.
 */
export function newGoogleFeeds(accountNames: string[], existing: NewsFeed[], options?: GoogleNewsOptions): { add: NewsFeed[]; skipped: string[] } {
  const have = accountsWithFeed(existing);
  const add: NewsFeed[] = [];
  const skipped: string[] = [];
  for (const name of [...new Set(accountNames)]) {
    if (have.has(name)) skipped.push(name);
    else add.push(googleNewsFeedFor(name, options));
  }
  return { add, skipped };
}

/** Does this address look like a feed a person can add, or is it a web page (no feed in it)? Only a hint. */
export function feedAddressHint(url: string): string | null {
  const u = url.trim();
  if (!u) return null;
  if (!/^https:\/\//i.test(u)) return 'Only https addresses are fetched.';
  if (/\.(html?|php|aspx?)(\?|$)/i.test(u) && !/(rss|atom|feed)/i.test(u)) return 'This looks like a web page. Use the address of its RSS or Atom feed.';
  return null;
}
