/**
 * Notification bell
 * =================
 *
 * With the `today_digest` feature on (default) the bell reads the server feed (GET /api/notifications):
 * overdue and due-soon activities, stale accounts and opportunities, search-index problems. What you
 * dismiss or snooze is stored on the server, so it stays gone after a reload. The Today page shows the
 * same feed in full.
 *
 * With the feature off the old behaviour stays: notifications are rebuilt in the browser from the
 * activity due dates every 5 minutes and live only in memory.
 */
import { rowButtonProps } from '../../utils/a11y';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { anchorPanel, type PanelPos } from '../../utils/layout/anchorPanel';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Bell, BellOff, X, AlertCircle, CheckCheck, Info, AlertTriangle, Trash2, ArrowRight, Clock, Undo2, SunMedium } from 'lucide-react';
import { getActionItems } from '../../services/api';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { useNotifications } from '../../hooks/useNotifications';
import {
  badgeCount,
  buildLegacyNotifications,
  compareNotifications,
  notificationPath,
  type LegacyNotification,
} from '../../utils/notifications/notifications';
import { PersonalLock } from './IncludePrivateChip';
import { isMaskedRow, PRIVATE_ACTIVITY_TITLE, toggleUnhidden, useUnhiddenRows } from '../../utils/account/personalAccounts';
import { NotificationIcon } from '../today/notificationIcons';

const PANEL_ROWS = 30;

/** Bell button + portal panel; the content is supplied by the digest or the legacy variant. */
function BellShell({
  badge,
  title,
  headBadge,
  toolbar,
  children,
  footer,
}: {
  badge: number;
  title: string;
  headBadge?: string;
  toolbar?: (close: () => void) => React.ReactNode;
  children: (close: () => void) => React.ReactNode;
  footer?: (close: () => void) => React.ReactNode;
}) {
  const [showPanel, setShowPanel] = useState(false);
  // Used to position the portal panel relative to the bell button
  const bellRef = useRef<HTMLButtonElement>(null);
  const [panelPos, setPanelPos] = useState<PanelPos | null>(null);
  const close = () => setShowPanel(false);

  // Recompute panel position whenever it opens or the window resizes
  useEffect(() => {
    if (!showPanel) return;
    const compute = () => {
      if (!bellRef.current) return;
      setPanelPos(anchorPanel(bellRef.current));
    };
    compute();
    window.addEventListener('resize', compute);
    return () => window.removeEventListener('resize', compute);
  }, [showPanel]);

  useEffect(() => {
    if (!showPanel) return;
    const onEsc = (e: KeyboardEvent) => e.key === 'Escape' && setShowPanel(false);
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [showPanel]);

  return (
    <div className="relative">
      <button
        ref={bellRef}
        onClick={() => setShowPanel((v) => !v)}
        className={`notif-bell${showPanel ? ' is-open' : ''}`}
        title="Notifications: reminders to tick off, snooze or dismiss (the same items as Today, as an inbox)"
        aria-label={badge > 0 ? `Notifications, ${badge} need attention` : 'Notifications'}
        aria-haspopup="dialog"
        aria-expanded={showPanel}
      >
        <Bell className="w-[18px] h-[18px]" />
        <span className="bx-tool-label">Notifications</span>
        {badge > 0 && <span className="notif-badge">{badge > 9 ? '9+' : badge}</span>}
      </button>

      {/* Rendered as a portal onto document.body so it sits in the root stacking context and can never be
          clipped by the sticky TopNav stacking context */}
      {showPanel && panelPos && createPortal(
        <>
          <div role="presentation" className="fixed inset-0" style={{ zIndex: 110 }} onClick={close} />
          <div className="notif-panel" role="dialog" aria-label={title} style={{ zIndex: 111, ...panelPos }}>
            <div className="notif-head">
              <div className="notif-title">
                <span className="notif-title-icon"><Bell className="w-4 h-4" /></span>
                <h3>{title}</h3>
                {headBadge && <span className="notif-unread">{headBadge}</span>}
              </div>
              <button onClick={close} className="notif-iconbtn" aria-label="Close">
                <X className="w-4 h-4" />
              </button>
            </div>
            {toolbar?.(close)}
            <div className="notif-list">{children(close)}</div>
            {footer?.(close)}
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return (
    <div className="notif-empty">
      <span className="notif-empty-icon"><BellOff className="w-6 h-6" /></span>
      <p>You're all caught up</p>
      <small>{text}</small>
    </div>
  );
}

const severityClass = { error: 't-error', warning: 't-warning', info: 't-info' } as const;

function DigestBell() {
  const { feed, error, lastAction, actions } = useNotifications(true);
  const navigate = useNavigate();
  const unhidden = useUnhiddenRows();
  const attention = badgeCount(feed);
  // The bell is the place to work items off: only what needs action (errors and warnings);
  // information (updates, auto-archived, new notes) stays on the Today page.
  const rows = feed ? feed.notifications.filter((n) => n.severity !== 'info').sort(compareNotifications) : [];
  const shown = rows.slice(0, PANEL_ROWS);

  return (
    <BellShell
      badge={attention}
      title="Notifications"
      headBadge={attention > 0 ? `${attention} need attention` : undefined}
      toolbar={(close) => (
        <div className="notif-toolbar">
          <Link to="/today" onClick={close} className="notif-toolbar-link">
            <SunMedium className="w-3.5 h-3.5" /> Open Today
          </Link>
          {rows.length > 0 && (
            <button onClick={() => void actions.dismissAll()} className="is-danger">
              <Trash2 className="w-3.5 h-3.5" /> Dismiss all
            </button>
          )}
        </div>
      )}
      footer={() =>
        lastAction ? (
          <div className="notif-undo" role="status">
            <span>{lastAction.label}</span>
            <button onClick={() => void actions.undo()}><Undo2 className="w-3.5 h-3.5" /> Undo</button>
          </div>
        ) : error ? (
          <div className="notif-undo is-error" role="alert">{error}</div>
        ) : null
      }
    >
      {(close) =>
        rows.length === 0 ? (
          <Empty text="Overdue activities and stale accounts will show up here." />
        ) : (
          <>
            {shown.map((n) => (
              <div
                key={n.key}
                className={`notif-item has-actions ${severityClass[n.severity]} is-unread`}
                {...rowButtonProps(() => {
                  close();
                  navigate(notificationPath(n));
                })}
              >
                <span className="notif-ico"><NotificationIcon kind={n.kind} /></span>
                <div className="notif-body">
                  <div className="notif-row">
                    <h4 className={isMaskedRow(n, unhidden) ? 'private-row-title' : undefined}>
                      {isMaskedRow(n, unhidden) ? <><PersonalLock className="!ml-0" />{PRIVATE_ACTIVITY_TITLE}</> : <>{n.is_personal && <PersonalLock className="!ml-0 !mr-1" />}{n.title}</>}
                    </h4>
                  </div>
                  <p>{isMaskedRow(n, unhidden) ? 'Personal account' : n.subtitle}</p>
                  <span className="notif-link">Open <ArrowRight className="w-3 h-3" /></span>
                </div>
                <div className="notif-actions">
                  {n.is_personal && (
                    <button
                      aria-label={isMaskedRow(n, unhidden) ? 'Show this private activity' : 'Hide this private activity'}
                      title={isMaskedRow(n, unhidden) ? 'Show this private activity' : 'Hide it again'}
                      onClick={(e) => { e.stopPropagation(); toggleUnhidden(n.key); }}
                    >
                      {isMaskedRow(n, unhidden) ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    </button>
                  )}
                  <button
                    aria-label="Snooze for 1 week"
                    title="Snooze for 1 week"
                    onClick={(e) => {
                      e.stopPropagation();
                      void actions.snooze([n.key], 7);
                    }}
                  >
                    <Clock className="w-3.5 h-3.5" />
                  </button>
                  <button
                    aria-label="Dismiss"
                    title="Dismiss"
                    onClick={(e) => {
                      e.stopPropagation();
                      void actions.dismiss([n.key]);
                    }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
            {rows.length > shown.length && (
              <Link to="/today" onClick={close} className="notif-more">
                {rows.length - shown.length} more on the Today page <ArrowRight className="w-3 h-3" />
              </Link>
            )}
          </>
        )
      }
    </BellShell>
  );
}

// ---------------------------------------------------------------------------
// Feature flag off: the old behaviour (browser-side, in memory only)
// ---------------------------------------------------------------------------

interface LegacyEntry extends LegacyNotification {
  timestamp: Date;
  read: boolean;
}

function LegacyBell() {
  const [notifications, setNotifications] = useState<LegacyEntry[]>([]);

  useEffect(() => {
    const check = async () => {
      try {
        const items = await getActionItems();
        const fresh = buildLegacyNotifications(items);
        setNotifications((prev) => {
          const existing = new Set(prev.map((n) => n.id));
          return [...prev, ...fresh.filter((n) => !existing.has(n.id)).map((n) => ({ ...n, timestamp: new Date(), read: false }))];
        });
      } catch (error) {
        console.error('Failed to check due dates:', error);
      }
    };
    void check();
    const interval = setInterval(check, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  const unread = notifications.filter((n) => !n.read).length;
  const markAsRead = (id: string) => setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  const icon = (type: LegacyNotification['type']) =>
    type === 'error' ? <AlertCircle className="w-4 h-4" /> : type === 'warning' ? <AlertTriangle className="w-4 h-4" /> : <Info className="w-4 h-4" />;
  const formatTime = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  return (
    <BellShell
      badge={unread}
      title="Notifications"
      headBadge={unread > 0 ? `${unread} new` : undefined}
      toolbar={() =>
        notifications.length > 0 ? (
          <div className="notif-toolbar">
            <button onClick={() => setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))} disabled={unread === 0}>
              <CheckCheck className="w-3.5 h-3.5" /> Mark all read
            </button>
            <button onClick={() => setNotifications([])} className="is-danger">
              <Trash2 className="w-3.5 h-3.5" /> Clear all
            </button>
          </div>
        ) : null
      }
    >
      {() =>
        notifications.length === 0 ? (
          <Empty text="Overdue and upcoming action items will show up here." />
        ) : (
          notifications.map((n) => (
            <div key={n.id} className={`notif-item t-${n.type}${n.read ? '' : ' is-unread'}`} {...rowButtonProps(() => markAsRead(n.id))}>
              <span className="notif-ico">{icon(n.type)}</span>
              <div className="notif-body">
                <div className="notif-row">
                  <h4>{n.title}</h4>
                  <time>{formatTime(n.timestamp)}</time>
                </div>
                <p>{n.message}</p>
                <a href={`/activity?edit=${n.actionItemId}`} className="notif-link" onClick={(e) => e.stopPropagation()}>
                  View action item <ArrowRight className="w-3 h-3" />
                </a>
              </div>
              <button
                className="notif-dismiss"
                aria-label="Dismiss"
                onClick={(e) => {
                  e.stopPropagation();
                  setNotifications((prev) => prev.filter((x) => x.id !== n.id));
                }}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))
        )
      }
    </BellShell>
  );
}

export default function NotificationCenter() {
  const isEnabled = useFeatureFlags();
  return isEnabled('today_digest') ? <DigestBell /> : <LegacyBell />;
}
