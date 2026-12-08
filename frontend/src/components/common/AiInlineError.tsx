import { Link } from 'react-router-dom';
import { AlertCircle, RefreshCw } from 'lucide-react';
import type { AiErrorInfo } from '../../utils/health/aiStatus';

/** Inline error for an AI card: what happened, Retry, and the way to Settings → AI. Replaces native alerts. */
export default function AiInlineError({ error, onRetry, className = '' }: { error: AiErrorInfo; onRetry?: () => void; className?: string }) {
  return (
    <div role="alert" data-testid="ai-inline-error" className={`ai-inline-error flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-error bg-error-light px-3 py-2 text-xs text-error-dark ${className}`}>
      <AlertCircle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
      <span className="flex-1 min-w-[12rem]">{error.message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} className="inline-flex items-center gap-1 rounded-full border border-error px-2 py-0.5 font-medium hover:bg-surface transition-colors">
          <RefreshCw className="w-3 h-3" /> Retry
        </button>
      )}
      {error.kind === 'unavailable' && (
        <Link to="/settings?section=ai" className="underline font-medium">Open AI settings</Link>
      )}
    </div>
  );
}
