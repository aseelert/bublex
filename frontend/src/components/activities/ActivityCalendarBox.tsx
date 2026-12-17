import { useEffect, useState } from 'react';
import { CalendarPlus, Copy, Info } from 'lucide-react';
import { getCalendarInfo } from '../../services/api';
import { activityIcsUrl, feedUrl, isLocalUrl, toWebcal } from '../../utils/calendar/calendarUrls';
import type { CalendarInfo } from '../../types';

interface ActivityCalendarBoxProps {
  /** Saved activity id; null for a new one (nothing to download yet). */
  activityId: number | null;
  hasDueDate: boolean;
  /** "Show in my calendar" switch; off means no .ics download for this activity. */
  inCalendar?: boolean;
  /** Only the subscribe-to-feed part, expanded (activities page). */
  feedOnly?: boolean;
}

/** Under the due date: add this activity to a calendar, and how to get all of them as a calendar feed. */
function ActivityCalendarBox({ activityId, hasDueDate, inCalendar = true, feedOnly = false }: ActivityCalendarBoxProps) {
  const [info, setInfo] = useState<CalendarInfo | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    getCalendarInfo().then((i) => alive && setInfo(i)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (info && !info.enabled) return null;

  // With a login the subscription address carries the feed token: a calendar app cannot log in
  const feedLink = info ? feedUrl(info.feed_url, { token: info.feed_token }) : '';
  const webcalLink = info ? toWebcal(feedUrl(info.webcal_url, { token: info.feed_token })) : '';

  const copy = async () => {
    if (!info) return;
    try {
      await navigator.clipboard.writeText(feedLink);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard not available: the link stays visible to copy by hand */
    }
  };

  const local = info ? isLocalUrl(info.feed_url) : true;

  return (
    <div className="mt-2 space-y-1.5">
      {feedOnly ? null : !inCalendar ? (
        <p className="text-[11px] text-apple-gray-500">Show in my calendar is off: this activity is not in the calendar feed and has no .ics.</p>
      ) : activityId !== null && hasDueDate ? (
        <a
          href={activityIcsUrl(activityId)}
          download
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-100"
          title="Download an .ics file; open it to add this activity to Apple Calendar or Outlook"
        >
          <CalendarPlus className="w-3.5 h-3.5" /> Add to calendar
        </a>
      ) : (
        <p className="text-[11px] text-apple-gray-500">Save the activity with a due date to add it to your calendar.</p>
      )}
      <details open={feedOnly} className="text-[11px] text-apple-gray-600 rounded-lg border border-apple-gray-200 px-2 py-1.5">
        <summary className="cursor-pointer inline-flex items-center gap-1 font-medium text-apple-gray-700">
          <Info className="w-3 h-3" /> Calendar feed for all activities
        </summary>
        <div className="mt-1.5 space-y-1.5">
          <p>One subscription shows every open activity with a due date and keeps it up to date.</p>
          {info && (
            <div className="flex items-center gap-1">
              <code className="flex-1 min-w-0 truncate bg-apple-gray-100 rounded px-1.5 py-1 font-mono select-all">{feedLink}</code>
              <button type="button" onClick={copy} className="p-1 rounded hover:bg-apple-gray-100" aria-label="Copy feed link" title="Copy feed link">
                <Copy className="w-3.5 h-3.5" />
              </button>
              {copied && <span className="text-success-dark">Copied</span>}
            </div>
          )}
          <ul className="list-disc pl-4 space-y-0.5">
            <li>
              <strong>Apple Calendar / Mail (this Mac):</strong>{' '}
              File → New Calendar Subscription, paste the <code>http://</code> link above.{' '}
              {info && !local && <a className="text-primary underline" href={webcalLink}>Subscribe</a>}
            </li>
            <li>
              <strong>Outlook (desktop):</strong> Add calendar → Subscribe from web, paste the link.
            </li>
            <li>
              <strong>Exchange, Outlook on the web, Teams:</strong> these run in the cloud and cannot reach <code>localhost</code>. Use <em>Add to calendar</em> for single activities, or subscribe in the Outlook desktop app (Teams shows that calendar).
            </li>
          </ul>
          {local && <p className="text-warning-dark">The link points at this computer, so only apps on it can subscribe.</p>}
        </div>
      </details>
    </div>
  );
}

export default ActivityCalendarBox;
