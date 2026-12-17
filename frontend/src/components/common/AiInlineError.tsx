import { Link } from 'react-router-dom';
import { AlertCircle, RefreshCw, Square } from 'lucide-react';
import type { AiErrorInfo } from '../../utils/health/aiStatus';

/**
 * Inline error for an AI card: what happened, Retry, and the way to Settings → AI. Replaces native alerts.
 * A stop by the user (`kind: 'stopped'`) is said plainly, in neutral colours: it is not a failure.
 */
export default function AiInlineError({ error, onRetry, className = '' }: { error: AiErrorInfo; onRetry?: () => void; className?: string }) {
  const stopped = error.kind === 'stopped';
  const tone = stopped ? 'border-apple-gray-300 bg-apple-gray-50 text-apple-gray-700' : 'border-error bg-error-light text-error-dark';
  return (
    <div role={stopped ? 'status' : 'alert'} data-testid="ai-inline-error" data-kind={error.kind}
      className={`ai-inline-error flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-xs ${tone} ${className}`}>
      {stopped ? <Square className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />}
      <span className="flex-1 min-w-[12rem]">{error.message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium hover:bg-surface transition-colors ${stopped ? 'border-apple-gray-300' : 'border-error'}`}>
          <RefreshCw className="w-3 h-3" /> {stopped ? 'Start again' : 'Retry'}
        </button>
      )}
      {error.kind === 'unavailable' && (
        <Link to="/settings?section=ai" className="underline font-medium">Open AI settings</Link>
      )}
    </div>
  );
}
