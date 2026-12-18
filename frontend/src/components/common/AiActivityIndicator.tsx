import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import { stopAiTask } from '../../services/api/ai-stop.api';
import { showToast } from './Toast';
import { refreshAiActivity, useAiActivity } from '../../hooks/useAiActivity';
import { summarizeAiActivity } from '../../utils/health/aiActivity';
import { dockStopAction, stopTargets, stoppedToast } from '../../utils/ai/aiStop';
import AiBubbles from './AiBubbles';

/** The bubbles inside the round dock button: size and horizontal position (px), the rest is CSS. */
const ORB_BUBBLES: [number, number][] = [[9, 8], [6, 22], [11, 15], [7, 29], [5, 12], [8, 24]];

/**
 * Shown only while the AI side is busy: a model writing for a feature, the Bubbler, or notes waiting in the
 * indexing queue. Bubble dock: a round button with soft rising bubbles (violet while the AI writes, blue while the
 * search index is built, both when both run), two short lines under it and a card with each task, its provider
 * and model. Click for Settings -> AI.
 *
 * Everything shown here can be stopped. The X on the button's top right corner stops what runs: with one task it
 * stops it at once; with several it opens the card, where every task has its own X and "Stop all" ends them all.
 */
export default function AiActivityIndicator() {
  const activity = useAiActivity();
  const summary = summarizeAiActivity(activity);
  const [stopping, setStopping] = useState<string | null>(null); // 'all', a task id, or null
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement | null>(null);
  const targets = stopTargets(activity);
  const action = dockStopAction(targets);

  // the pinned card closes on a click elsewhere, on Escape, and when nothing is left to choose from
  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent) => { if (!wrap.current?.contains(event.target as Node)) setOpen(false); };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);
  useEffect(() => { if (open && action !== 'choose') setOpen(false); }, [open, action]);

  if (!summary.busy) return null;

  const stop = async (id?: string) => {
    setStopping(id ?? 'all');
    try {
      const out = await stopAiTask(id);
      showToast(stoppedToast(out.stopped), 'info');
    } catch {
      showToast('It could not be stopped.', 'error');
    } finally {
      setStopping(null);
      refreshAiActivity();
    }
  };
  const onDockStop = () => {
    if (action === 'stop') void stop(targets[0].id);
    else setOpen(value => !value);
  };
  const stopLabel = action === 'stop' ? `Stop ${targets[0].title}` : `Stop an AI task (${targets.length} are running)`;

  if (summary.dock) {
    return (
      <span className="bx-aiact-wrap" ref={wrap}>
      {action !== 'none' && (
        <button type="button" className="bx-aiact-stop" onClick={onDockStop} disabled={stopping !== null} data-testid="ai-activity-stop"
          aria-label={stopLabel} title={stopLabel} aria-expanded={action === 'choose' ? open : undefined}>
          <X aria-hidden="true" />
        </button>
      )}
      <Link to="/settings?section=ai" className={`bx-aiact tone-${summary.tone ?? 'write'}`} data-testid="ai-activity"
        aria-label={`${summary.label}. ${summary.detail} Open Settings, AI.`} role="status">
        <span className="bx-aiact-orb" aria-hidden="true">
          {ORB_BUBBLES.map(([size, left], i) => (
            <i key={i} style={{ width: size, height: size, left }} />
          ))}
        </span>
        <span className="bx-aiact-txt" aria-hidden="true"><b>{summary.dock[0]}</b><span>{summary.dock[1]}</span></span>
      </Link>
      <span className={`bx-aiact-pop${open ? ' is-open' : ''}`} data-testid="ai-activity-pop">
        <span className="bx-aiact-pop-h">{summary.rows.length > 1 ? `${summary.rows.length} AI tasks running` : 'AI at work'}</span>
        {summary.rows.map((row, i) => (
          <span key={row.stopId ?? i} className={`bx-aiact-row tone-${row.tone}${row.stopId ? ' has-stop' : ''}`}>
            <span className="bx-aiact-dot" />
            <span className="bx-aiact-row-main">
              <b>{row.title}</b>
              {row.where && <small>{row.where}</small>}
            </span>
            <span className="bx-aiact-row-meta">
              {row.meta}
              {row.started && <small>since {row.started}</small>}
            </span>
            {row.stopId && (
              <button type="button" className="bx-aiact-row-stop" onClick={() => void stop(row.stopId)} disabled={stopping !== null}
                data-testid="ai-activity-row-stop" aria-label={`Stop ${row.title}`} title={`Stop ${row.title}`}>
                <X aria-hidden="true" />
              </button>
            )}
          </span>
        ))}
        <span className="bx-aiact-pop-f">
          <Link to="/settings?section=ai">Open Settings → AI</Link>
          {targets.length > 1 && (
            <button type="button" className="bx-aiact-stop-all" onClick={() => void stop()} disabled={stopping !== null} data-testid="ai-activity-stop-all">
              Stop all
            </button>
          )}
        </span>
      </span>
      </span>
    );
  }
  return (
    <Link
      to="/settings?section=ai"
      title={summary.detail}
      data-testid="ai-activity"
      className="inline-flex items-center gap-1.5 rounded-full border border-apple-blue-200 bg-apple-blue-50 px-2.5 py-1 text-[11px] font-medium text-apple-blue-700 hover:bg-apple-blue-100 transition-colors whitespace-nowrap"
    >
      <AiBubbles variant="dots" label={summary.detail} />
      <span>{summary.label}</span>
    </Link>
  );
}
