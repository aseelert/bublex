import { Link } from 'react-router-dom';
import { useAiStatus } from '../../hooks/useAiStatus';
import type { AiState } from '../../utils/health/aiStatus';

const DOT: Record<AiState, string> = { ok: 'ok', 'no-model': 'warning', down: 'error', off: 'unknown', unknown: 'unknown' };

/**
 * AI status button: green dot when Ollama answers, amber when the chat model is missing, red when it does not answer (grey while unknown or switched off). The label shows
 * on hover and keyboard focus; a click opens Settings → AI.
 *  - `round` (default): a round button next to the data-storage button (top bar and credit row).
 *  - `dock`: a button of the Bubble dock on the main page, with the dock's own tooltip.
 */
export default function AiStatusPill({ variant = 'round' }: { variant?: 'round' | 'dock' }) {
  const status = useAiStatus();
  // AI switched off on purpose (feature flag `ai`): a grey dot, no alarm
  const dot = <span className={`bx-store-dot is-${DOT[status.state]}`} />;
  if (variant === 'dock') {
    return (
      <Link
        to="/settings?section=ai"
        className="bx-dock-btn bx-aistatus-dock"
        data-testid="ai-status-pill"
        data-state={status.state}
        aria-label={`${status.label}. ${status.detail}`}
      >
        <span className="bx-ai-mark" aria-hidden="true">AI</span>
        {dot}
        <span className="bx-tool-label">{status.label}</span>
        <span className="bx-tip">{status.label}</span>
      </Link>
    );
  }
  return (
    <Link
      to="/settings?section=ai"
      className="bx-store-btn bx-aistatus-btn"
      data-testid="ai-status-pill"
      data-state={status.state}
      aria-label={`${status.label}. ${status.detail}`}
    >
      <span className="bx-ai-mark" aria-hidden="true">AI</span>
      {dot}
      <span className="bx-aistatus-tip" role="tooltip">{status.label}</span>
    </Link>
  );
}
