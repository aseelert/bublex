/**
 * NewsOpeners
 * ===========
 *
 * "Context and notes" of the outreach page: the newest headlines about the account. A click adds one to the
 * instructions as the opener of the message, a second click takes it out. Reads what is already downloaded
 * (it never starts a download) and shows nothing while the news feeds are off or know nothing about the account.
 */
import { useEffect, useState } from 'react';
import { Check, Newspaper } from 'lucide-react';
import { getLatestNews, type LatestNewsItem } from '../../services/api';
import { relativeDate } from '../account-page/overview/NewsList';
import { newsOpener } from '../personal-sources/newsGroups';
import { itemKey } from '../personal-sources/shared';
import { useNewsEnabled } from '../personal-sources/usePersonalSourcesEnabled';
import { toggleLine } from './linkedinLogic';

const SHOWN = 4;

export default function NewsOpeners({ accountId, text, onText }: { accountId: number; text: string; onText: (text: string) => void }) {
  const enabled = useNewsEnabled();
  const [items, setItems] = useState<LatestNewsItem[]>([]);

  useEffect(() => {
    if (!enabled) { setItems([]); return; }
    let cancelled = false;
    getLatestNews({ include_private: true, limit: 500 })
      .then(r => { if (!cancelled) setItems(r.items.filter(i => i.accounts.some(a => a.id === accountId)).slice(0, SHOWN)); })
      .catch(() => { if (!cancelled) setItems([]); });
    return () => { cancelled = true; };
  }, [enabled, accountId]);

  if (items.length === 0) return null;
  return (
    <div className="bx-lx-news" data-testid="linkedin-news">
      <div className="bx-lx-sublabel">Open with news <small>click a headline to use it</small></div>
      {items.map(i => {
        const line = newsOpener(i);
        const on = text.split('\n').includes(line);
        return (
          <button key={itemKey(i)} type="button" className={on ? 'is-on' : ''} aria-pressed={on} onClick={() => onText(toggleLine(text, line))}>
            {on ? <Check className="w-3.5 h-3.5" /> : <Newspaper className="w-3.5 h-3.5" />}
            <span>{i.title}</span>
            <small>{i.date ? relativeDate(i.date) : i.source}</small>
          </button>
        );
      })}
    </div>
  );
}
