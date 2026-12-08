import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { History as HistoryIcon, X } from 'lucide-react';
import { getHistory, type HistoryEntityType, type HistoryEvent } from '../../services/api/history.api';
import { changeLines, eventTime, headline } from '../../utils/history/historyFormat';
import AiBubbles from './AiBubbles';

interface HistoryPopoverProps {
  entityType: HistoryEntityType;
  entityId: number;
  /** account: also the events of its activities, opportunities and notes. */
  scope?: 'record' | 'account';
  /** Button look: compact icon + text. */
  className?: string;
}

const WIDTH = 360;

/**
 * "History" button with a small popover: the change log of one record (who or what changed what, and when).
 * Loads when opened; waiting shows the bubbles. Escape or a click outside closes it. Rows are written by the server
 * (see GET /history); note text is never part of it.
 */
export default function HistoryPopover({ entityType, entityId, scope = 'record', className = '' }: HistoryPopoverProps) {
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<HistoryEvent[] | null>(null);
  const [error, setError] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.right - WIDTH, window.innerWidth - WIDTH - 8));
    setPos({ left, top: r.bottom + 6 });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setEvents(null);
    setError(false);
    const query = scope === 'account' ? { account_id: entityId, limit: 40 } : { entity_type: entityType, entity_id: entityId, limit: 40 };
    getHistory(query)
      .then((r) => { if (!cancelled) setEvents(r.events); })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [open, entityType, entityId, scope]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); button.current?.focus(); }
    };
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!panel.current?.contains(t) && !button.current?.contains(t)) setOpen(false);
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('mousedown', onDown);
    return () => { document.removeEventListener('keydown', onKey, true); document.removeEventListener('mousedown', onDown); };
  }, [open]);

  return (
    <>
      <button
        ref={button}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="History of changes"
        data-testid="history-button"
        className={className || 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-surface border border-apple-gray-200 text-apple-gray-800 text-sm font-medium shadow-sm hover:border-apple-gray-300 hover:bg-apple-gray-50 transition-colors'}
      >
        <HistoryIcon className="w-4 h-4" /> History
      </button>
      {open && createPortal(
        <div
          ref={panel}
          role="dialog"
          aria-label="History"
          data-testid="history-popover"
          className="fixed rounded-xl border border-apple-gray-200 bg-surface shadow-xl text-left"
          style={{ left: pos.left, top: pos.top, width: WIDTH, maxWidth: 'calc(100vw - 16px)', maxHeight: 'min(420px, calc(100vh - 80px))', zIndex: 1060, display: 'flex', flexDirection: 'column' }}
        >
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-apple-gray-200">
            <b className="text-sm text-apple-gray-900">History</b>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close history" className="p-1 rounded-md hover:bg-apple-gray-100 text-apple-gray-500">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="overflow-y-auto px-4 py-3 min-h-0">
            {error ? (
              <p className="text-sm text-apple-gray-600">The history could not be loaded.</p>
            ) : events === null ? (
              <AiBubbles variant="field" label="Loading history" />
            ) : events.length === 0 ? (
              <p className="text-sm text-apple-gray-600">No changes recorded yet. The history starts with the next change.</p>
            ) : (
              <ul className="space-y-3">
                {events.map((event) => {
                  const lines = changeLines(event);
                  return (
                    <li key={event.id} className="text-sm">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="font-medium text-apple-gray-900">{headline(event)}</span>
                        <span className="text-xs text-apple-gray-500 whitespace-nowrap">{eventTime(event.created_at)}</span>
                      </div>
                      {scope === 'account' && event.label && (
                        <div className="text-xs text-apple-gray-500 break-words">{event.entity_type}: {event.label}</div>
                      )}
                      {lines.length > 0 && (
                        <ul className="mt-0.5 text-apple-gray-700 break-words">
                          {lines.map((line) => <li key={line}>{line}</li>)}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
