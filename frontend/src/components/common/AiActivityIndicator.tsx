import { Link } from 'react-router-dom';
import { useAiActivity } from '../../hooks/useAiActivity';
import { summarizeAiActivity } from '../../utils/health/aiActivity';
import AiBubbles from './AiBubbles';
import { useLayoutContext } from '../../contexts/LayoutContext';

/**
 * Small header chip shown only while the AI side is busy: Ollama answering or embedding, or notes
 * waiting in the indexing queue. Click for details in Settings -> AI / Ollama -> Search Index.
 */
export default function AiActivityIndicator() {
  const summary = summarizeAiActivity(useAiActivity());
  const bubble = useLayoutContext().layout === 'bubble';
  if (!summary.busy) return null;
  if (bubble && summary.dock) {
    // Bubble dock: a round button with bubbles rising inside it and two short lines of text under it.
    return (
      <Link to="/settings?section=ai" className="bx-aiact" data-testid="ai-activity" aria-label={summary.detail} title={summary.detail} role="status">
        <span className="bx-aiact-orb" aria-hidden="true">
          <i /><i /><i /><i />
        </span>
        <span className="bx-aiact-txt"><b>{summary.dock[0]}</b>{summary.dock[1]}</span>
        <span className="bx-tip">{summary.detail}</span>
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
