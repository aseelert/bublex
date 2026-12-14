import { Link } from 'react-router-dom';
import { useAiActivity } from '../../hooks/useAiActivity';
import { summarizeAiActivity } from '../../utils/health/aiActivity';
import AiBubbles from './AiBubbles';

/** The bubbles inside the round dock button: size and horizontal position (px), the rest is CSS. */
const ORB_BUBBLES: [number, number][] = [[9, 8], [6, 22], [11, 15], [7, 29], [5, 12], [8, 24]];

/**
 * Shown only while the AI side is busy: a model writing for a feature, the Bubbler, or notes waiting in the
 * indexing queue. Bubble dock: a round button with soft rising bubbles (violet while the AI writes, blue while the
 * search index is built, both when both run), two short lines under it and a popover with each task, its provider
 * and model. Click for Settings -> AI.
 */
export default function AiActivityIndicator() {
  const summary = summarizeAiActivity(useAiActivity());
  if (!summary.busy) return null;
  if (summary.dock) {
    return (
      <Link to="/settings?section=ai" className={`bx-aiact tone-${summary.tone ?? 'write'}`} data-testid="ai-activity"
        aria-label={`${summary.label}. ${summary.detail} Open Settings, AI.`} role="status">
        <span className="bx-aiact-orb" aria-hidden="true">
          {ORB_BUBBLES.map(([size, left], i) => (
            <i key={i} style={{ width: size, height: size, left }} />
          ))}
        </span>
        <span className="bx-aiact-txt" aria-hidden="true"><b>{summary.dock[0]}</b><span>{summary.dock[1]}</span></span>
        <span className="bx-aiact-pop" aria-hidden="true">
          <span className="bx-aiact-pop-h">{summary.rows.length > 1 ? `${summary.rows.length} AI tasks running` : 'AI at work'}</span>
          {summary.rows.map((row, i) => (
            <span key={i} className={`bx-aiact-row tone-${row.tone}`}>
              <span className="bx-aiact-dot" />
              <span className="bx-aiact-row-main">
                <b>{row.title}</b>
                {row.where && <small>{row.where}</small>}
              </span>
              <span className="bx-aiact-row-meta">
                {row.meta}
                {row.started && <small>since {row.started}</small>}
              </span>
            </span>
          ))}
          <span className="bx-aiact-pop-f">Open Settings → AI</span>
        </span>
      </Link>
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
