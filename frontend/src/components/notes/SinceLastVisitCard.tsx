import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { getAccountChanges, type AccountChangeItem, type AccountChanges } from '../../services/api/account-changes.api';
import { lastVisit, recordVisit, fullDate, shortDate, shouldShowSinceCard, VISIT_AFTER_MS } from '../../utils/account/accountVisits';


const MAX_LINES = 5;

const LABEL: Record<AccountChangeItem['type'], string> = {
  note_new: 'New note',
  note_updated: 'Note updated',
  activity_created: 'New activity',
  activity_completed: 'Activity completed',
  activity_overdue: 'Now overdue',
  opportunity_new: 'New opportunity',
  opportunity_changed: 'Opportunity changed',
  file_new: 'New file',
};

function summary(c: AccountChanges['counts']): string {
  const parts: [number, string][] = [
    [c.notes_new, 'new notes'], [c.notes_updated, 'notes updated'], [c.activities_created, 'activities created'],
    [c.activities_completed, 'completed'], [c.activities_overdue, 'now overdue'],
    [c.opportunities_new + c.opportunities_changed, 'opportunity changes'], [c.files_new, 'new files'],
  ];
  return parts.filter(([n]) => n > 0).map(([n, l]) => `${n} ${l}`).join(' · ');
}

interface Props {
  accountId: number;
  onOpenNote: (noteId: number) => void;
  onOpenSection?: (section: 'activities' | 'opportunities') => void;
  /** Bubble look (lilac speech bubble); otherwise a plain bordered card. */
  bubble: boolean;
}

/**
 * "Since your last visit": shown at the top of the notes list when the last visit to this account is 3+ days ago.
 * The last visit is kept in the browser (see accountVisits.ts) and is recorded after 30 s on the account, when
 * leaving it after that, or with "Got it".
 */
export default function SinceLastVisitCard({ accountId, onOpenNote, onOpenSection, bubble }: Props) {
  const [data, setData] = useState<AccountChanges | null>(null);
  const [hidden, setHidden] = useState(false);
  const openedAt = useRef(Date.now());

  useEffect(() => {
    setData(null);
    setHidden(false);
    openedAt.current = Date.now();
    let cancelled = false;
    const since = lastVisit(accountId);
    if (shouldShowSinceCard(since)) {
      getAccountChanges(accountId, since!, 20)
        .then(result => { if (!cancelled) setData(result); })
        .catch(() => { /* the card is a nicety: stay quiet */ });
    }
    const timer = window.setTimeout(() => recordVisit(accountId), VISIT_AFTER_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (Date.now() - openedAt.current >= VISIT_AFTER_MS) recordVisit(accountId);
    };
  }, [accountId]);

  if (hidden || !data || data.total === 0) return null;

  const open = (item: AccountChangeItem) => {
    if (item.type.startsWith('note') || item.type === 'file_new') onOpenNote(item.note_id ?? item.id);
    else if (item.type.startsWith('activity')) onOpenSection?.('activities');
    else onOpenSection?.('opportunities');
  };
  const dismiss = () => { recordVisit(accountId); setHidden(true); };
  const shown = data.items.slice(0, MAX_LINES);
  const more = data.total - shown.length;

  return (
    <section className={bubble ? 'bx-since' : 'bx-since is-plain'} aria-label="Since your last visit" data-testid="since-last-visit">
      <header>
        <b>Since your last visit · {shortDate(data.since)}</b>
        <button type="button" className="bx-since-x" onClick={dismiss} title="Got it" aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
      </header>
      <p className="bx-since-sum">{summary(data.counts)}</p>
      <ul>
        {shown.map(item => (
          <li key={`${item.type}-${item.id}`}>
            <button type="button" onClick={() => open(item)} title={`Open: ${item.title}`}>
              <span className="bx-since-kind">{LABEL[item.type]}</span>
              <span className="bx-since-title">{item.title}</span>
              <span className="bx-since-date">{item.date ? fullDate(item.date) : ''}</span>
            </button>
          </li>
        ))}
      </ul>
      {more > 0 && <p className="bx-since-more">+ {more} more</p>}
      <button type="button" className="bx-since-ok" onClick={dismiss}>Got it</button>
    </section>
  );
}
