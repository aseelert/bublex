import { ArrowUp, Square } from 'lucide-react';
import AiBubbles from './AiBubbles';

/**
 * The round Send button of every AI composer (account chat, Ask about the account, manager report chat, Bubbler,
 * Home). While the answer is written the same button is the Stop button: an arrow turns into a square, in the same
 * place, so the hand does not have to move. Without `onStop` it shows the bubbles and waits.
 */
export default function AiSendButton({
  busy = false, onStop, disabled = false, stopping = false, large = false,
  label = 'Send', stopLabel = 'Stop', stopTitle = 'Stop the answer. Nothing is saved.', className = '',
}: {
  /** An answer is being written. */
  busy?: boolean;
  /** Stops the running answer; makes the button a Stop button while `busy`. */
  onStop?: () => void;
  /** Nothing to send yet. */
  disabled?: boolean;
  /** The stop was asked for and is on its way. */
  stopping?: boolean;
  /** 36 px instead of 32 px, for the big one-line fields. */
  large?: boolean;
  label?: string;
  stopLabel?: string;
  stopTitle?: string;
  className?: string;
}) {
  const cls = `ai-send${large ? ' ai-send-lg' : ''} ${className}`.trim();
  if (busy && onStop) {
    return (
      <button type="button" className={`${cls} is-stop`} disabled={stopping} aria-label={stopLabel} title={stopTitle} data-testid="ai-stop"
        onClick={(event) => { event.preventDefault(); event.stopPropagation(); onStop(); }}>
        <Square aria-hidden="true" />
      </button>
    );
  }
  return (
    <button type="submit" className={`${cls}${busy ? ' is-busy' : ''}`} disabled={disabled || busy} aria-label={label} title={busy ? undefined : label}>
      {busy ? <AiBubbles variant="dots" /> : <ArrowUp aria-hidden="true" />}
    </button>
  );
}
