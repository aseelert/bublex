import { useCallback, useEffect, useRef, useState } from 'react';
import { useEscapeClose } from '../../../hooks/useDialogClose';
import { AlertTriangle, CheckCircle2, Circle, Copy, Download, Loader2, XCircle } from 'lucide-react';
import {
  applyUpdate,
  getUpdatePlan,
  getUpdateStatus,
  type UpdatePlan,
  type UpdateStatus,
} from '../../../services/api';
import {
  blockersText,
  formatBytes,
  nextPollAction,
  restoreHint,
  runStateLabel,
  stepStateLabel,
  updateMode,
  pollTimedOut,
} from '../../../utils/updates/updateApply';

const POLL_MS = 2000;

const errorText = (e: unknown, fallback: string): string => {
  const r = (e as { response?: { status?: number; data?: { detail?: unknown } } })?.response;
  if (r?.status === 403) return 'Update now is switched off. Enable the feature "update_apply" under Features first.';
  const d = r?.data?.detail;
  if (typeof d === 'string') return d;
  if (d && typeof d === 'object' && Array.isArray((d as { blockers?: string[] }).blockers)) return (d as { blockers: string[] }).blockers.join(' ');
  return fallback;
};

/** "Update now" for the Updates card: preflight, confirmation with backup location, live progress that survives the restart. */
export function UpdateNowPanel({ visible }: { visible: boolean }) {
  const [plan, setPlan] = useState<UpdatePlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [polling, setPolling] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const jobId = useRef<string | null>(null);
  const startedAt = useRef<number>(0);
  const [gaveUp, setGaveUp] = useState(false);

  const loadPlan = useCallback(() => {
    getUpdatePlan().then((p) => { setPlan(p); setPlanError(null); }).catch((e) => setPlanError(errorText(e, 'The update plan could not be loaded.')));
  }, []);

  useEffect(() => {
    if (!visible) return;
    loadPlan();
    // An update may already be running (page reloaded mid-update): pick it up.
    getUpdateStatus().then((s) => { if (s.state === 'running' || s.state === 'restarting') { jobId.current = s.job_id ?? null; startedAt.current = Date.now(); setStatus(s); setPolling(true); } }).catch(() => undefined);
  }, [visible, loadPlan]);

  useEffect(() => {
    if (!polling) return;
    let cancelled = false;
    const tick = async () => {
      let action: ReturnType<typeof nextPollAction> = 'continue';
      try {
        const s = await getUpdateStatus();
        if (cancelled) return;
        setStatus(s);
        action = nextPollAction({ ok: true, status: s }, jobId.current);
      } catch {
        // The backend is restarting: requests fail for a few seconds. Not an error.
        action = nextPollAction({ ok: false });
      }
      if (cancelled) return;
      if (action === 'continue' && pollTimedOut(startedAt.current, Date.now())) { setPolling(false); setGaveUp(true); return; }
      if (action === 'reload') { window.location.reload(); return; }
      if (action === 'show_failure') { setPolling(false); return; }
      timer.current = setTimeout(tick, POLL_MS);
    };
    timer.current = setTimeout(tick, POLL_MS);
    return () => { cancelled = true; if (timer.current) clearTimeout(timer.current); };
  }, [polling]);

  useEscapeClose(() => setConfirming(false), confirming && !starting);

  if (!visible) return null;
  if (planError) return <p className="text-xs text-apple-gray-500">{planError}</p>;
  if (!plan) return null;

  const mode = updateMode(plan);
  const target = plan.target.commit ? plan.target.commit.slice(0, 7) : 'the latest commit on main';

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* text stays visible */ }
  };

  const start = async () => {
    setStarting(true);
    setStartError(null);
    try {
      const started = await applyUpdate();
      jobId.current = started.job_id ?? null;
      startedAt.current = Date.now();
      setGaveUp(false);
      setConfirming(false);
      setStatus({ state: 'running', steps: [], backup: { directory: plan.backup.directory, files: [] }, before: null, after: null, error: null });
      setPolling(true);
    } catch (e) {
      setStartError(errorText(e, 'The update could not be started.'));
    } finally {
      setStarting(false);
    }
  };

  // Progress / result view
  if (status && status.state !== 'idle') {
    const dir = status.backup?.directory ?? plan.backup.directory;
    return (
      <div className="rounded-lg border border-apple-gray-200 bg-surface p-3 space-y-3 text-xs" data-testid="update-progress">
        <div className="flex items-center gap-2 font-semibold text-apple-gray-800 text-sm">
          {status.state === 'failed' ? <XCircle className="w-4 h-4 text-error" /> : status.state === 'done' ? <CheckCircle2 className="w-4 h-4 text-success" /> : <Loader2 className="w-4 h-4 animate-spin text-primary" />}
          {runStateLabel(status.state)}
        </div>
        {gaveUp && <p className="rounded border border-warning bg-warning-light text-warning-dark p-2">The backend did not answer for 10 minutes. Check it in a terminal (./scripts/bublex.sh status), then reload this page. Your backup is in the folder below.</p>}
        {status.state === 'restarting' && <p className="text-apple-gray-600">The backend restarts now. This page keeps checking and reloads when it is back.</p>}
        <ul className="space-y-1">
          {status.steps.map((s) => (
            <li key={s.name} className="flex items-start gap-2">
              {s.state === 'done' ? <CheckCircle2 className="w-3.5 h-3.5 text-success mt-0.5" /> : s.state === 'failed' ? <XCircle className="w-3.5 h-3.5 text-error mt-0.5" /> : s.state === 'running' ? <Loader2 className="w-3.5 h-3.5 animate-spin text-primary mt-0.5" /> : <Circle className="w-3.5 h-3.5 text-apple-gray-400 mt-0.5" />}
              <span><span className="text-apple-gray-800">{s.name}</span> <span className="text-apple-gray-500">({stepStateLabel(s.state)})</span>{s.detail && <span className="block text-apple-gray-500">{s.detail}</span>}</span>
            </li>
          ))}
        </ul>
        {dir && <p className="text-apple-gray-600">Backup folder: <span className="font-mono break-all">{dir}</span></p>}
        {status.state === 'failed' && (
          <div className="rounded border border-error bg-error-light text-error-dark p-2 space-y-1">
            <div>{status.error ?? 'The update failed.'}</div>
            <div>{restoreHint(dir)}</div>
          </div>
        )}
        {status.before && (
          <p className="text-apple-gray-600">
            Before: {status.before.notes} notes, {status.before.activities} activities
            {status.after ? ` | After: ${status.after.notes} notes, ${status.after.activities} activities` : ''}
          </p>
        )}
        {status.state === 'failed' && (
          <button type="button" onClick={() => { setStatus(null); loadPlan(); }} className="px-3 py-1.5 rounded-md border border-apple-gray-300 text-xs font-medium hover:bg-apple-gray-50">Close</button>
        )}
      </div>
    );
  }

  if (mode === 'homebrew') {
    const cmd = plan.upgrade_command ?? 'brew upgrade bublex';
    return (
      <div className="rounded-lg border border-apple-gray-200 bg-surface p-3 text-xs space-y-1">
        <div className="font-semibold text-apple-gray-700">Installed with Homebrew: update from the terminal</div>
        <div className="flex items-center gap-2"><code className="font-mono bg-apple-gray-100 px-2 py-1 rounded">{cmd}</code>
          <button type="button" onClick={() => copy(cmd)} className="inline-flex items-center gap-1 text-primary hover:underline"><Copy className="w-3 h-3" /> {copied ? 'Copied' : 'Copy'}</button></div>
        <p className="text-apple-gray-500">Back up first (Settings &gt; Backup &amp; Scheduler &gt; Run now). Migrations run when the backend starts.</p>
      </div>
    );
  }

  if (mode === 'manual') {
    return (
      <div className="rounded-lg border border-apple-gray-200 bg-surface p-3 text-xs space-y-1">
        <div className="font-semibold text-apple-gray-700">Update by hand</div>
        <p className="text-apple-gray-500">Bublex could not tell how it was installed, so it will not update itself. Back up first, then follow the steps above.</p>
      </div>
    );
  }

  if (mode === 'blocked') {
    return (
      <div className="rounded-lg border border-warning bg-warning-light text-warning-dark p-3 text-xs space-y-1" data-testid="update-blockers">
        <div className="font-semibold flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Update now is not possible yet</div>
        <ul className="list-disc pl-4">{blockersText(plan).map((b) => <li key={b}>{b}</li>)}</ul>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-white text-xs font-medium hover:bg-primary-hover"
      >
        <Download className="w-3.5 h-3.5" /> Update now
      </button>
      {confirming && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="Confirm update">
          <div className="bg-surface rounded-xl shadow-xl max-w-lg w-full p-5 space-y-3 text-sm max-h-[90vh] overflow-y-auto">
            <h4 className="text-base font-semibold text-apple-gray-900">Update to {target}?</h4>
            <p className="text-apple-gray-700">
              From <span className="font-mono">{plan.current.commit?.slice(0, 7) ?? '?'}</span> to <span className="font-mono">{target}</span> ({plan.target.behind_count} new {plan.target.behind_count === 1 ? 'change' : 'changes'}). The backend restarts and the page reloads.
            </p>
            <div className="rounded-lg bg-info-light border border-info p-2 text-xs text-blue-900">
              <div className="font-semibold">Backup first</div>
              <div>Your database and search index are copied to:</div>
              <div className="font-mono break-all">{plan.backup.directory}</div>
              {plan.backup.will_write.length > 0 && (
                <ul className="list-disc pl-4 mt-1 font-mono break-all">{plan.backup.will_write.map((p) => <li key={p}>{p}</li>)}</ul>
              )}
              <div className="mt-1">Free space: {formatBytes(plan.backup.free_bytes)}{plan.backup.encrypted ? ' | encrypted like your other backups' : ''}</div>
              <div>If the backup fails, nothing is updated.</div>
            </div>
            <div>
              <div className="text-xs font-semibold text-apple-gray-700 mb-1">Steps</div>
              <ol className="list-decimal pl-4 space-y-0.5 text-xs text-apple-gray-800">{plan.steps.map((s) => <li key={s}>{s}</li>)}</ol>
            </div>
            {plan.dependency_files_changed.length > 0 && (
              <p className="text-xs text-apple-gray-600">Dependencies change ({plan.dependency_files_changed.join(', ')}), so setup runs too. This can take a few minutes.</p>
            )}
            {startError && <p className="text-xs text-error-dark">{startError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" disabled={starting} onClick={() => setConfirming(false)} className="px-3 py-1.5 rounded-md border border-apple-gray-300 text-xs font-medium hover:bg-apple-gray-50">Cancel</button>
              <button type="button" disabled={starting} onClick={start} className="px-3 py-1.5 rounded-md bg-primary text-white text-xs font-medium hover:bg-primary-hover disabled:opacity-50">
                {starting ? 'Starting…' : 'Update now'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
