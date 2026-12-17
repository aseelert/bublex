import { Square } from 'lucide-react';

/**
 * The Stop control that sits next to the AI bubbles while an AI action runs in place (summary, rewrite, chat
 * answer, brief, playbook, goal review). One look everywhere; the caller's `onStop` aborts the request (see
 * `useCancelableRequest().stop`), which also stops the model on the server. In a composer the Send button itself
 * turns into Stop: see `AiSendButton`.
 */
export default function AiStopButton({ onStop, label = 'Stop', title = 'Stop the AI. Nothing is saved.', className = '', compact = false }: {
  onStop: () => void;
  /** Button text; with `compact` only the icon is shown and this is the accessible name. */
  label?: string;
  title?: string;
  className?: string;
  /** Icon only (for tight toolbars). */
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      className={`ai-stop${compact ? ' ai-stop-compact' : ''} ${className}`.trim()}
      onClick={(event) => { event.preventDefault(); event.stopPropagation(); onStop(); }}
      title={title}
      aria-label={compact ? label : undefined}
      data-testid="ai-stop"
    >
      <Square aria-hidden="true" />
      {!compact && <span>{label}</span>}
    </button>
  );
}
