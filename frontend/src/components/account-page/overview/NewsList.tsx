import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import type { NewsItem } from '../../../services/api';
import { isHttpLink, itemKey } from '../../personal-sources/shared';

/** One headline; only http(s) links from the feed become an anchor, opened in a new tab. */
export function NewsLine({ item }: { item: NewsItem }) {
  return (
    <li className="text-sm">
      {isHttpLink(item.link) ? (
        <a href={item.link} target="_blank" rel="noopener noreferrer" className="group hover:text-primary" title={item.summary}>
          <span className="text-apple-gray-800 line-clamp-2">{item.title}<ExternalLink className="inline w-3 h-3 ml-1 opacity-50 group-hover:opacity-100" aria-hidden="true" /></span>
        </a>
      ) : (
        <span className="block text-apple-gray-800 line-clamp-2" title={item.summary}>{item.title}</span>
      )}
      <span className="text-xs text-apple-gray-500">{item.date ?? ''} · {item.source}{item.matched.length > 0 && ` · ${item.matched.slice(0, 3).join(', ')}`}</span>
    </li>
  );
}

/** Headline lines without their own list element, so several groups can share one list. */
export function NewsLines({ items, limit }: { items: NewsItem[]; limit: number }) {
  return <>{items.slice(0, limit).map((n) => <NewsLine key={itemKey(n)} item={n} />)}</>;
}

/** "3 days ago" style date for a feed date (ISO or RFC date); falls back to the raw text. */
export function relativeDate(raw: string | null, now = Date.now()): string {
  if (!raw) return '';
  const t = Date.parse(raw);
  if (Number.isNaN(t)) return raw;
  const days = Math.floor((now - t) / 86_400_000);
  if (days < 1) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return new Date(t).toISOString().slice(0, 10);
}

function NewsCard({ item }: { item: NewsItem }) {
  const initial = (item.source.trim()[0] ?? '?').toUpperCase();
  const body = (
    <>
      <span className="bx-news-ico" aria-hidden="true">{initial}</span>
      <span className="bx-news-main">
        <span className="bx-news-title">{item.title}</span>
        <span className="bx-news-meta">
          {item.source}{item.date ? ` · ${relativeDate(item.date)}` : ''}{item.matched.length > 0 && ` · ${item.matched.slice(0, 3).join(', ')}`}
        </span>
      </span>
    </>
  );
  return (
    <li>
      {isHttpLink(item.link)
        ? <a href={item.link} target="_blank" rel="noopener noreferrer" className="bx-news-card" title={item.summary}>{body}<ExternalLink className="bx-news-out" aria-hidden="true" /></a>
        : <span className="bx-news-card" title={item.summary}>{body}</span>}
    </li>
  );
}

/** The news of one account as card lists: headlines of the customer, then Vendor and partners; each group shows `limit` and has its own "Show all". */
export function NewsCards({ groups, limit = 5 }: { groups: { id: string; label: string; items: NewsItem[] }[]; limit?: number }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const shown = groups.filter((g) => g.items.length > 0);
  return (
    <div className="bx-news-groups">
      {shown.map((g) => {
        const all = !!open[g.id];
        return (
          <section key={g.id} aria-label={g.label}>
            {shown.length > 1 && <h5 className="bx-news-group">{g.label} <span className="bx-count">{g.items.length}</span></h5>}
            <ul className="bx-news">
              {(all ? g.items : g.items.slice(0, limit)).map((n) => <NewsCard key={itemKey(n)} item={n} />)}
            </ul>
            {!all && g.items.length > limit && (
              <button type="button" className="bx-showall-btn" onClick={() => setOpen((o) => ({ ...o, [g.id]: true }))}>Show all ({g.items.length})</button>
            )}
          </section>
        );
      })}
    </div>
  );
}
