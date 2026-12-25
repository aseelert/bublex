/**
 * Today page
 * ==========
 *
 * One page for "what needs me now" (BL-009 / BL-033): overdue and due-this-week activities, stale
 * accounts and opportunities, and search-index problems, from GET /api/notifications. Every row opens
 * the item and has one-click Done (activities), Snooze (1 day / 1 week) and Dismiss; what you dismiss
 * or snooze is stored on the server. Works in light and dark mode (page tokens).
 * Needs the `today_digest` feature (Settings → Admin → Features).
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { addLocalDays } from '../../utils/date';
import { featuresLink } from '../../utils/settings/featuresLink';
import { Link, useNavigate } from 'react-router-dom';
import { Check, ChevronDown, ChevronRight, Clock, Eye, EyeOff, RefreshCw, RotateCcw, Trash2, Undo2, X } from 'lucide-react';
import TopNav from '../common/TopNav';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { useNotifications } from '../../hooks/useNotifications';
import { getNotifications, type AppNotification } from '../../services/api/notifications.api';
import { daysUntil, groupNotifications, notificationPath, snoozeLabel, SNOOZE_CHOICES } from '../../utils/notifications/notifications';
import { NotificationIcon } from './notificationIcons';
import AiBubbles from '../common/AiBubbles';
import { PersonalLock } from '../common/IncludePrivateChip';
import { isMaskedRow, PRIVATE_ACTIVITY_TITLE, toggleUnhidden, useUnhiddenRows } from '../../utils/account/personalAccounts';
import CleanupLink from '../cleanup/CleanupLink';

/** A short list per section, the rest one click away. */
const SECTION_ROWS = 6;

/** "Good morning" etc. for a page header. */
export function greeting(hour: number): string {
  if (hour < 5) return 'Good evening';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

type Actions = ReturnType<typeof useNotifications>['actions'];

/** One clock button that opens a small menu: 1 day, 1 week, 1 month, until I undo, or a custom date. */
export function SnoozeMenu({ onSnooze }: { onSnooze: (days: number) => void }) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState('');
  const wrap = useRef<HTMLSpanElement>(null);
  const customDays = custom ? daysUntil(custom) : null;
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  return (
    <span className="today-snoozemenu" ref={wrap}>
      <button type="button" className="today-icon" aria-haspopup="menu" aria-expanded={open} title="Snooze" aria-label="Snooze" onClick={() => setOpen((v) => !v)}>
        <Clock className="w-4 h-4" />
      </button>
      {open && (
        <span className="today-snoozepop" role="menu" aria-label="Snooze for">
          {SNOOZE_CHOICES.map((choice) => (
            <button key={choice.days} type="button" role="menuitem" onClick={() => { setOpen(false); onSnooze(choice.days); }}
              title={choice.days >= 3650 ? 'Hidden until you restore it (Dismissed and snoozed at the bottom of Today). A stale account comes back on its own once it has new activity.' : undefined}>
              {choice.label}
            </button>
          ))}
          <span className="today-snoozecustom" role="group" aria-label="Snooze until a date">
            <input type="date" value={custom} min={addLocalDays(1)} onChange={(e) => setCustom(e.target.value)} aria-label="Snooze until" />
            <button type="button" disabled={!customDays} onClick={() => { if (customDays) { setOpen(false); onSnooze(customDays); setCustom(''); } }}>Until</button>
          </span>
        </span>
      )}
    </span>
  );
}

const Row = memo(function Row({
  n,
  actions,
  onOpen,
  muted = false,
}: {
  n: AppNotification;
  actions: Actions;
  onOpen: (n: AppNotification) => void;
  muted?: boolean;
}) {
  const canCheck = !muted && n.can_complete && n.entity_id !== null;
  const unhidden = useUnhiddenRows();
  const priv = !!n.is_personal;
  const masked = isMaskedRow(n, unhidden);
  return (
    <li className={`today-row t-${n.severity}${muted ? ' is-muted' : ''}${canCheck ? ' has-check' : ''}${masked ? ' private-row' : ''}`}>
      {canCheck ? (
        <button
          type="button"
          className="today-check"
          onClick={() => void actions.completeActivity(n.entity_id as number)}
          title="Mark done"
          aria-label={masked ? 'Mark the private activity as done' : `Mark "${n.title}" as done`}
        >
          <Check className="w-3.5 h-3.5" />
        </button>
      ) : (
        <span className="today-ico"><NotificationIcon kind={n.kind} /></span>
      )}
      <button type="button" className="today-main" onClick={() => onOpen(n)} title="Open">
        {masked ? (
          <span className="today-title private-row-title"><PersonalLock className="!ml-0" />{PRIVATE_ACTIVITY_TITLE}</span>
        ) : (
          <span className="today-title">{priv && <PersonalLock className="!ml-0 !mr-1" />}{n.title}</span>
        )}
        <span className="today-sub">{masked ? 'Personal account' : n.subtitle}</span>
      </button>
      {priv && (
        <button type="button" className="private-eye" onClick={() => toggleUnhidden(n.key)}
          title={masked ? 'Show this private activity' : 'Hide it again'} aria-label={masked ? 'Show this private activity' : 'Hide this private activity'}>
          {masked ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
        </button>
      )}
      <div className="today-actions">
        {muted ? (
          <>
            <span className="today-state">
              {n.state === 'snoozed' && n.snoozed_until ? (snoozeLabel(n.snoozed_until) === 'when you undo it' ? 'Hidden until you undo it' : `Snoozed, back ${snoozeLabel(n.snoozed_until)}`) : 'Dismissed'}
            </span>
            <button type="button" className="today-btn" onClick={() => void actions.restore([n.key])} title="Show this notification again">
              <RotateCcw className="w-3.5 h-3.5" /> Restore
            </button>
          </>
        ) : (
          <>
            <SnoozeMenu onSnooze={(days) => void actions.snooze([n.key], days)} />
            <button type="button" className="today-icon" onClick={() => void actions.dismiss([n.key])} title="Dismiss" aria-label="Dismiss">
              <X className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    </li>
  );
});

function Section({
  id,
  title,
  hint,
  items,
  actions,
  onOpen,
}: {
  id: string;
  title: string;
  hint: string;
  items: AppNotification[];
  actions: Actions;
  onOpen: (n: AppNotification) => void;
}) {
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const rows = all ? items : items.slice(0, SECTION_ROWS);
  return (
    <section id={`today-sec-${id}`} className={`today-card today-sec-${id}`} aria-labelledby={`today-${id}`}>
      <header className="today-card-head">
        <button type="button" className="today-collapse" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          <h2 id={`today-${id}`}>{title}</h2>
          <span className="today-count">{items.length}</span>
        </button>
        <span className="today-hint">{hint}</span>
      </header>
      {open && (
        <>
          <ul className="today-list">
            {rows.map((n) => (
              <Row key={n.key} n={n} actions={actions} onOpen={onOpen} />
            ))}
          </ul>
          {items.length > rows.length && (
            <button type="button" className="today-more" onClick={() => setAll(true)}>
              Show all {items.length} ({items.length - rows.length} more)
            </button>
          )}
          {all && items.length > SECTION_ROWS && (
            <button type="button" className="today-more" onClick={() => setAll(false)}>
              Show fewer
            </button>
          )}
        </>
      )}
    </section>
  );
}

export default function TodayPage() {
  const isEnabled = useFeatureFlags();
  const enabled = isEnabled('today_digest');
  const { feed, loading, error, lastAction, actions } = useNotifications(enabled);
  const navigate = useNavigate();
  const [showHidden, setShowHidden] = useState(false);
  const [hidden, setHidden] = useState<AppNotification[]>([]);

  const sections = useMemo(() => groupNotifications(feed?.notifications ?? []), [feed]);
  const hiddenCount = feed ? feed.counts.snoozed + feed.counts.dismissed : 0;

  // The dismissed / snoozed list is loaded on demand and reloaded whenever the feed changes.
  useEffect(() => {
    if (!enabled || !showHidden) return;
    let cancelled = false;
    getNotifications({ status: 'all' })
      .then((all) => !cancelled && setHidden(all.notifications.filter((n) => n.state !== 'active')))
      .catch((err) => console.error('Failed to load dismissed notifications:', err));
    return () => {
      cancelled = true;
    };
  }, [enabled, showHidden, feed?.generated_at]);

  const open = (n: AppNotification) => navigate(notificationPath(n));
  const today = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const activeTotal = feed?.counts.active ?? 0;

  return (
    <div className="min-h-screen bg-apple-gray-50 today-page">
      <TopNav />
      <div className="max-w-5xl mx-auto px-6 py-6 space-y-5 today-wrap">
        <div className="flex flex-wrap items-center justify-between gap-3 today-head">
          <div className="flex items-center gap-3">
            <div>
              <p className="today-date">{today}</p>
              {/* "Today", not the greeting: the greeting belongs to Home, and two "Good morning" pages were confusing */}
              <h1 className="text-2xl font-semibold text-apple-gray-900">Today</h1>
              <p className="text-sm text-apple-gray-500">{activeTotal === 0 ? 'Nothing waits for you.' : `${activeTotal} thing${activeTotal === 1 ? '' : 's'} want${activeTotal === 1 ? 's' : ''} your attention. Tick it off, snooze it for a day or a week, or dismiss it.`}</p>
            </div>
          </div>
          {enabled && (
            <div className="flex flex-wrap items-center gap-2">
              <CleanupLink />
              <button type="button" className="today-tool" onClick={() => void actions.refresh()} title="Reload">
                <RefreshCw className={`w-4 h-4${loading ? ' animate-spin' : ''}`} /> Refresh
              </button>
              <button
                type="button"
                className={`today-tool${showHidden ? ' is-on' : ''}`}
                onClick={() => setShowHidden((v) => !v)}
                aria-pressed={showHidden}
                disabled={!showHidden && hiddenCount === 0}
              >
                <EyeOff className="w-4 h-4" /> Dismissed &amp; snoozed ({hiddenCount})
              </button>
              <button type="button" className="today-tool is-danger" onClick={() => void actions.dismissAll()} disabled={activeTotal === 0}>
                <Trash2 className="w-4 h-4" /> Dismiss all
              </button>
            </div>
          )}
        </div>

        {!enabled && <CleanupLink />}

        {!enabled && (
          <div className="today-card p-5 text-sm text-apple-gray-700">
            The Today digest is switched off. Turn on <span className="font-medium">Today digest</span> in{' '}
            <Link className="text-primary underline" to={featuresLink('today_digest')}>Settings → Admin → Features</Link>.
          </div>
        )}

        {enabled && error && (
          <div className="today-card p-3 text-sm text-error" role="alert">{error}</div>
        )}

        {enabled && lastAction && (
          <div className="today-undo" role="status">
            <span>{lastAction.label}</span>
            <button type="button" onClick={() => void actions.undo()}><Undo2 className="w-3.5 h-3.5" /> Undo</button>
            <button type="button" className="today-icon" onClick={() => actions.clearLastAction()} aria-label="Close"><X className="w-4 h-4" /></button>
          </div>
        )}

        {enabled && feed && (
          <>
            {sections.length === 0 ? (
              <div className="today-card today-empty">
                <span className="today-logo"><Check className="w-5 h-5" /></span>
                <p className="font-semibold text-apple-gray-900">You're all caught up</p>
                <p className="text-sm text-apple-gray-500">
                  Nothing is overdue, no account has gone quiet and the search index is healthy.
                </p>
              </div>
            ) : (
              <>
                <nav className="today-stats" aria-label="Jump to a section">
                  {sections.map((s) => (
                    <a key={s.id} href={`#today-sec-${s.id}`} className={`today-stat today-stat-${s.id}`}
                      onClick={(e) => { e.preventDefault(); document.getElementById(`today-sec-${s.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>
                      <b>{s.items.length}</b><span>{s.title}</span>
                    </a>
                  ))}
                </nav>
                <div className="today-board">{sections.map((s) => <Section key={s.id} id={s.id} title={s.title} hint={s.hint} items={s.items} actions={actions} onOpen={open} />)}</div>
              </>
            )}

            {showHidden && (
              <section className="today-card" aria-label="Dismissed and snoozed">
                <header className="today-card-head">
                  <h2 className="text-sm font-semibold text-apple-gray-800">Dismissed &amp; snoozed</h2>
                  <span className="today-hint">A dismissed notification only comes back when something changes</span>
                </header>
                {hidden.length === 0 ? (
                  <p className="p-4 text-sm text-apple-gray-500">Nothing dismissed or snoozed right now.</p>
                ) : (
                  <ul className="today-list">
                    {hidden.map((n) => (
                      <Row key={n.key} n={n} actions={actions} onOpen={open} muted />
                    ))}
                  </ul>
                )}
              </section>
            )}

            <p className="text-xs text-apple-gray-400">
              Stale accounts: no activity (note, meeting or other entry) for more than {feed.thresholds.stale_account_days} days. Stale opportunities: not checked for more than{' '}
              {feed.thresholds.stale_opportunity_days} days. Due soon: within {feed.thresholds.due_soon_days} days. Change these in{' '}
              <Link className="underline" to="/settings">Settings → Activities</Link>.
              {feed.truncated && ' The list was cut at the server limit.'}
            </p>
          </>
        )}

        {enabled && !feed && loading && <AiBubbles variant="field" label="Loading Today" />}
      </div>
    </div>
  );
}
