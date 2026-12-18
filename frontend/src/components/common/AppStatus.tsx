import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CloudOff, RefreshCw, X } from 'lucide-react';
import { useAppHealth } from '../../hooks/useAppHealth';
import { connectivityMessage, issuesSignature, worstLevel } from '../../utils/health/appHealth';
import { UPDATING_EVENT } from '../../utils/updates/updateProgress';

const DISMISSED_KEY = 'appStatusDismissed';

function readDismissed(): string {
  try {
    return sessionStorage.getItem(DISMISSED_KEY) ?? '';
  } catch {
    return '';
  }
}

/**
 * Non-blocking status overlays, mounted once in App:
 * - a small pill at the top when the browser is offline or the backend cannot be reached;
 * - a corner chip when Ollama or the search index has a problem (details on click, dismissible
 *   until the set of problems changes).
 */
export default function AppStatus() {
  const { connectivity, issues, retryNow } = useAppHealth();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState<string>(readDismissed);
  // While an update runs the backend restarts on purpose; the update window explains it, so no "cannot be reached" pill.
  const [updating, setUpdating] = useState(() => document.documentElement.hasAttribute('data-updating'));
  useEffect(() => {
    const on = (e: Event) => setUpdating(Boolean((e as CustomEvent<boolean>).detail));
    window.addEventListener(UPDATING_EVENT, on);
    return () => window.removeEventListener(UPDATING_EVENT, on);
  }, []);

  const signature = issuesSignature(issues);
  const level = worstLevel(issues);

  // A new problem set reopens a dismissed chip; a resolved one clears the remembered dismissal.
  useEffect(() => {
    if (signature === '' && dismissed !== '') {
      setDismissed('');
      try { sessionStorage.removeItem(DISMISSED_KEY); } catch { /* storage unavailable */ }
    }
  }, [signature, dismissed]);

  const message = updating ? null : connectivityMessage(connectivity);
  const showChip = !updating && connectivity === 'online' && level !== null && dismissed !== signature;

  // While the chip shows, tell the page (CSS in globals.css adds bottom padding) so the chip never covers a control.
  const chipRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = document.documentElement;
    if (!showChip) return;
    root.setAttribute('data-service-chip', open ? 'open' : 'on');
    const height = chipRef.current?.offsetHeight ?? 0;
    // chip height + its 12 px offset + a little air; 56 px when it cannot be measured
    root.style.setProperty('--service-chip-space', `${height > 0 ? height + 24 : 56}px`);
    return () => {
      root.removeAttribute('data-service-chip');
      root.style.removeProperty('--service-chip-space');
    };
  }, [showChip, open, issues.length]);

  const dismiss = () => {
    setDismissed(signature);
    setOpen(false);
    try { sessionStorage.setItem(DISMISSED_KEY, signature); } catch { /* storage unavailable */ }
  };

  return (
    <>
      {message && (
        <div
          role="status"
          aria-live="polite"
          data-testid="connectivity-banner"
          className="fixed top-[78px] left-1/2 -translate-x-1/2 z-[60] flex items-center gap-2 rounded-full border border-warning bg-warning-light px-3 py-1.5 text-xs font-medium text-warning-dark shadow-lg"
        >
          <CloudOff className="w-4 h-4 flex-shrink-0" />
          <span>{message}</span>
          <button
            onClick={retryNow}
            className="inline-flex items-center gap-1 rounded-full border border-warning px-2 py-0.5 hover:bg-surface transition-colors"
          >
            <RefreshCw className="w-3 h-3" />
            Retry now
          </button>
        </div>
      )}

      {showChip && (
        <div ref={chipRef} className="fixed bottom-3 right-3 z-40 flex flex-col items-end gap-2" data-testid="service-chip">
          {open && (
            <div className="w-80 rounded-lg border border-apple-gray-200 bg-surface p-3 text-xs shadow-xl">
              <ul className="space-y-2">
                {issues.map(issue => (
                  <li key={issue.key}>
                    <p className={`font-semibold ${issue.level === 'error' ? 'text-error-dark' : 'text-warning-dark'}`}>{issue.label}</p>
                    <p className="mt-0.5 text-apple-gray-600">{issue.detail}</p>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex items-center justify-between">
                <Link
                  to="/settings?section=ai"
                  onClick={() => setOpen(false)}
                  className="text-apple-blue-600 hover:text-apple-blue-700 underline"
                >
                  Open AI / Ollama settings
                </Link>
                <button onClick={retryNow} className="inline-flex items-center gap-1 text-apple-gray-600 hover:text-apple-gray-900">
                  <RefreshCw className="w-3 h-3" /> Check again
                </button>
              </div>
            </div>
          )}
          <div
            className={`flex items-center gap-1 rounded-full border shadow-md text-xs font-medium ${
              level === 'error'
                ? 'border-error bg-error-light text-error-dark'
                : 'border-warning bg-warning-light text-warning-dark'
            }`}
          >
            <button
              onClick={() => setOpen(value => !value)}
              aria-expanded={open}
              className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
              {issues.length === 1 ? issues[0].label : `${issues.length} service problems`}
            </button>
            <button onClick={dismiss} title="Hide until something changes" aria-label="Dismiss" className="pr-2 py-1 opacity-70 hover:opacity-100">
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}
