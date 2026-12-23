import type { LatestNewsItem } from '../../services/api';
import { toLocalDay } from '../../utils/date';

export interface NewsFilter {
  query: string;
  /** Only headlines about one of the user's accounts. */
  onlyAccounts: boolean;
  /** Only this account (null = all). */
  accountId: number | null;
}

/** Headlines that hold every word of the query (headline, summary, source or account name), and the chosen account. */
export function filterNews(items: LatestNewsItem[], { query, onlyAccounts, accountId }: NewsFilter): LatestNewsItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => {
    if (onlyAccounts && i.accounts.length === 0) return false;
    if (accountId != null && !i.accounts.some((a) => a.id === accountId)) return false;
    const text = [i.title, i.summary, i.source, ...i.accounts.map((a) => a.name)].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** The accounts named in the headlines, by name, with their number of headlines. */
export function newsAccounts(items: LatestNewsItem[]): { id: number; name: string; count: number }[] {
  const byId = new Map<number, { id: number; name: string; count: number }>();
  for (const i of items) {
    for (const a of i.accounts) {
      const known = byId.get(a.id);
      if (known) known.count += 1;
      else byId.set(a.id, { ...a, count: 1 });
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export interface NewsGroup { label: string; items: LatestNewsItem[] }

const daysBefore = (now: Date, days: number) => toLocalDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - days));

/** Today, Yesterday, Last 7 days, Older, No date. The order of the items is kept; empty groups are left out. */
export function groupNews(items: LatestNewsItem[], now = new Date()): NewsGroup[] {
  const today = daysBefore(now, 0);
  const yesterday = daysBefore(now, 1);
  const week = daysBefore(now, 7);
  const groups: NewsGroup[] = ['Today', 'Yesterday', 'Last 7 days', 'Older', 'No date'].map((label) => ({ label, items: [] }));
  for (const i of items) {
    const day = i.date?.slice(0, 10) ?? '';
    const at = !day ? 4 : day >= today ? 0 : day === yesterday ? 1 : day > week ? 2 : 3;
    groups[at].items.push(i);
  }
  return groups.filter((g) => g.items.length > 0);
}

/** The headline as an instruction for the message writer; the user can edit it before the message is written. */
export function newsOpener(item: Pick<LatestNewsItem, 'title' | 'source'>): string {
  return `Open with this news: "${item.title}" (${item.source})`;
}
