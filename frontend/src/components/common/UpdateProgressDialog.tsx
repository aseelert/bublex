import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, Copy, Minimize2, RefreshCw, XCircle, AlertTriangle } from 'lucide-react';
import AiBubbles from './AiBubbles';
import { getMigrationStatus, getUpdateStatus, getUpdateStatusFallback, getVersionInfo, type UpdateStatus } from '../../services/api';
import {
  UNREACHABLE_HINT_MS,
  UPDATE_STARTED_EVENT,
  UPDATING_EVENT,
  failedStepOf,
  failureAdvice,
  formatElapsed,
  headline,
  markSeen,
  nextUpdatePoll,
  progressRows,
  readSeen,
  shouldShowResult,
  validateAfterUpdate,
} from '../../utils/updates/updateProgress';

const POLL_MS = 2000;
const RELOADED_KEY = 'bublex.update.reloaded';

type Phase = 'hidden' | 'polling' | 'validating' | 'success' | 'failed' | 'timeout';

const announce = (on: boolean) => {
  document.documentElement.toggleAttribute('data-updating', on);
  window.dispatchEvent(new CustomEvent(UPDATING_EVENT, { detail: on }));
};

/** Earliest step start of the job: the wait limit counts from there, also after a page reload. */
const jobStart = (s: UpdateStatus | null): number => {
  const times = (s?.steps ?? []).map((x) => (x.started_at ? Date.parse(x.started_at) : NaN)).filter((t) => !Number.isNaN(t));
  return times.length ? Math.min(...times) : Date.now();
};

/** The page is served again (the frontend restarts as part of the update). */
async function frontendServes(): Promise<boolean> {
  try {
    const r = await fetch(`${window.location.origin}/`, { cache: 'no-store' });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Progress window of "Update now", mounted once in App. It appears when an update is started, and again after
 * any page reload while one runs (the pull and the frontend restart reload the page). It keeps polling through
 * the restart, checks the result (commit and migrations) and shows success, or which step failed and where the
 * backup is. Same behaviour in a browser and in the Mac app.
 */
export default function UpdateProgressDialog() {
  const [phase, setPhase] = useState<Phase>('hidden');
  const [minimised, setMinimised] = useState(false);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [reachable, setReachable] = useState(true);
  const [problems, setProblems] = useState<string[]>([]);
  const [timeoutReason, setTimeoutReason] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);
  const jobId = useRef<string | null>(null);
  const startedMs = useRef<number>(Date.now());
  const lastOkMs = useRef<number>(Date.now());
  const backupDir = useRef<string | null>(null);

  const remember = (s: UpdateStatus) => {
    setStatus(s);
    if (s.backup?.directory) backupDir.current = s.backup.directory;
  };

  const validate = useCallback(async (s: UpdateStatus) => {
    setPhase('validating');
    const expected = s.target_commit ?? s.after?.commit ?? null;
    const [version, migrations] = await Promise.all([
      getVersionInfo().catch(() => null),
      getMigrationStatus().catch(() => null),
    ]);
    const found = validateAfterUpdate(expected, version, migrations);
    if (found.length) {
      setProblems(found);
      setPhase('failed');
      return;
    }
    // Load the new frontend once (the old page may hold old code); the result is shown again after the reload.
    let reloaded: string | null = null;
    try { reloaded = sessionStorage.getItem(RELOADED_KEY); } catch { /* storage off */ }
    if (s.job_id && reloaded !== s.job_id) {
      for (let i = 0; i < 30 && !(await frontendServes()); i++) await new Promise((r) => setTimeout(r, 1000));
      try { sessionStorage.setItem(RELOADED_KEY, s.job_id); } catch { /* storage off */ }
      window.location.reload();
      return;
    }
    setPhase('success');
  }, []);

  const start = useCallback((id: string | null, first: UpdateStatus | null) => {
    jobId.current = id;
    startedMs.current = first ? jobStart(first) : Date.now();
    lastOkMs.current = Date.now();
    setProblems([]);
    setTimeoutReason('');
    setMinimised(false);
    if (first) remember(first);
    setPhase('polling');
  }, []);

  // On load: pick up a running update, or show a result this browser has not seen yet.
  useEffect(() => {
    getUpdateStatus()
      .then((s) => {
        if (s.state === 'running' || s.state === 'restarting') start(s.job_id ?? null, s);
        else if (shouldShowResult(s, readSeen(), Date.now())) {
          remember(s);
          jobId.current = s.job_id ?? null;
          if (s.state === 'failed') setPhase('failed');
          else void validate(s);
        }
      })
      .catch(() => undefined);
    const onStarted = (e: Event) => {
      const detail = (e as CustomEvent<{ jobId?: string | null; status?: UpdateStatus }>).detail ?? {};
      start(detail.jobId ?? null, detail.status ?? null);
    };
    window.addEventListener(UPDATE_STARTED_EVENT, onStarted);
    return () => window.removeEventListener(UPDATE_STARTED_EVENT, onStarted);
  }, [start, validate]);

  // Poll while the update runs. A failed request is the restart, never an error.
  useEffect(() => {
    if (phase !== 'polling') return;
    announce(true);
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      let result: { ok: true; status: UpdateStatus } | { ok: false };
      try {
        const s = await getUpdateStatus();
        result = { ok: true, status: s };
        lastOkMs.current = Date.now();
        if (!cancelled) { setReachable(true); if (!jobId.current || !s.job_id || s.job_id === jobId.current) remember(s); }
      } catch {
        result = { ok: false };
        if (!cancelled) setReachable(false);
        // backend down: if the update itself already failed (e.g. the new backend does not start), the dev server
        // has the status, so the window can say which step failed instead of waiting
        const fallback = await getUpdateStatusFallback();
        if (fallback && fallback.state === 'failed' && (!jobId.current || fallback.job_id === jobId.current)) {
          result = { ok: true, status: fallback };
          if (!cancelled) remember(fallback);
        }
      }
      if (cancelled) return;
      const outcome = nextUpdatePoll(result, { jobId: jobId.current, startedMs: startedMs.current, nowMs: Date.now() });
      if (outcome.kind === 'validate' && result.ok) { void validate(result.status); return; }
      if (outcome.kind === 'failed') { setPhase('failed'); return; }
      if (outcome.kind === 'timeout') { setTimeoutReason(outcome.reason); setPhase('timeout'); return; }
      timer = setTimeout(tick, POLL_MS);
    };
    timer = setTimeout(tick, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [phase, validate]);

  useEffect(() => { if (phase === 'hidden' || phase === 'success' || phase === 'failed') announce(false); }, [phase]);

  // A second hand for the elapsed times.
  useEffect(() => {
    if (phase !== 'polling' && phase !== 'validating') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [phase]);

  if (phase === 'hidden') return null;

  const close = () => { markSeen(status?.job_id ?? jobId.current); announce(false); setPhase('hidden'); };
  const busy = phase === 'polling' || phase === 'validating';
  const rows = progressRows(status, now);
  const dir = status?.backup?.directory ?? backupDir.current;
  const failedStep = failedStepOf(status);
  const unreachableFor = reachable ? 0 : now - lastOkMs.current;
  const title = phase === 'validating' ? 'Checking the new version'
    : phase === 'timeout' ? 'The update is taking too long'
      : phase === 'failed' && problems.length ? 'The update finished with problems'
        : headline(status, reachable);
  const details = [
    `Update ${status?.job_id ?? ''}: ${status?.state ?? phase}`,
    ...rows.map((r) => `${r.label}: ${r.state}${r.detail ? ` - ${r.detail}` : ''}`),
    status?.error ?? '', ...problems, dir ? `Backup: ${dir}` : '',
  ].filter(Boolean).join('\n');
  const copy = async () => { try { await navigator.clipboard.writeText(details); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* text stays visible */ } };

  if (minimised && busy) {
    return (
      <button
        type="button"
        onClick={() => setMinimised(false)}
        data-testid="update-progress-pill"
        className="fixed bottom-3 left-3 z-[90] inline-flex items-center gap-2 rounded-full border border-apple-gray-200 bg-surface px-3 py-1.5 text-xs font-medium text-apple-gray-800 shadow-lg"
      >
        <AiBubbles label="Updating" className="text-primary" />
        <span>{title}</span>
      </button>
    );
  }

  return (
    <div className="modal-backdrop" role="presentation" data-testid="update-progress-dialog">
      <div className="modal-content max-w-lg w-full space-y-4" role="dialog" aria-modal="true" aria-label="Update progress">
        <div className="flex items-start justify-between gap-3">
          <h3 className="text-lg font-semibold text-apple-gray-900 flex items-center gap-2">
            {phase === 'success' && <CheckCircle2 className="w-5 h-5 text-success flex-shrink-0" />}
            {phase === 'failed' && <XCircle className="w-5 h-5 text-error flex-shrink-0" />}
            {phase === 'timeout' && <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0" />}
            <span>{title}</span>
          </h3>
          {busy && (
            <button type="button" onClick={() => setMinimised(true)} className="p-1.5 rounded-lg hover:bg-apple-gray-100 text-apple-gray-500" aria-label="Hide the progress" title="Hide (keeps running)">
              <Minimize2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {busy && (
          <AiBubbles
            variant="field"
            className="text-primary rounded-lg"
            label={!reachable ? 'Bublex is restarting, waiting for it to answer' : phase === 'validating' ? 'Checking version and migrations' : title}
          />
        )}

        <ol className="space-y-1.5 text-sm" data-testid="update-steps">
          {rows.map((r) => (
            <li key={r.key} className="flex items-start gap-2" data-state={r.state}>
              <span className="mt-0.5 w-4 flex-shrink-0 flex justify-center">
                {r.state === 'done' ? <CheckCircle2 className="w-4 h-4 text-success" />
                  : r.state === 'failed' ? <XCircle className="w-4 h-4 text-error" />
                    : r.state === 'running' ? <AiBubbles label={r.label} className="text-primary" />
                      : <Circle className="w-4 h-4 text-apple-gray-300" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline justify-between gap-2">
                  <span className={r.state === 'pending' ? 'text-apple-gray-500' : 'text-apple-gray-900 font-medium'}>{r.label}</span>
                  {r.elapsedS != null && r.state !== 'pending' && <span className="text-xs text-apple-gray-500 tabular-nums flex-shrink-0">{formatElapsed(r.elapsedS)}</span>}
                </span>
                {r.detail && <span className="block text-xs text-apple-gray-500 break-words">{r.detail}</span>}
                {r.slow && <span className="block text-xs text-warning-dark">Takes longer than expected; it is stopped at its time limit.</span>}
              </span>
            </li>
          ))}
        </ol>

        {busy && !reachable && unreachableFor > UNREACHABLE_HINT_MS && (
          <p className="text-xs rounded-lg border border-warning bg-warning-light text-warning-dark p-2">
            Bublex has not answered for {formatElapsed(Math.round(unreachableFor / 1000))}. This window keeps waiting. If it stays like this, check it with
            Restart Bublex in the menu bar app or <span className="font-mono">./scripts/bublex.sh status</span> in a terminal.
          </p>
        )}

        {phase === 'success' && (
          <p className="text-sm text-apple-gray-700">
            Bublex runs <span className="font-mono">{(status?.target_commit ?? status?.after?.commit ?? '').slice(0, 7) || 'the new version'}</span>, all migrations are applied.
            {status?.before && status?.after && ` Notes: ${status.before.notes} before, ${status.after.notes} after. Activities: ${status.before.activities} before, ${status.after.activities} after.`}
          </p>
        )}

        {(phase === 'failed' || phase === 'timeout') && (
          <div className="rounded-lg border border-error bg-error-light text-error-dark p-3 text-xs space-y-1.5" data-testid="update-error">
            {phase === 'timeout' && <p className="font-medium">{timeoutReason}</p>}
            {/* the server appends its own restore hint; the backup line below says the same */}
            {status?.error && <p className="break-words">{status.error.split(' Your backup is in ')[0]}</p>}
            {problems.map((p) => <p key={p} className="break-words">{p}</p>)}
            {failureAdvice(phase === 'timeout' ? null : (failedStep ?? (problems.length ? 'verify' : null)), dir).map((a) => <p key={a} className="break-words">{a}</p>)}
          </div>
        )}

        {dir && phase !== 'failed' && phase !== 'timeout' && (
          <p className="text-xs text-apple-gray-500">Backup: <span className="font-mono break-all">{dir}</span></p>
        )}

        <div className="flex flex-wrap justify-end gap-2">
          {(phase === 'failed' || phase === 'timeout') && (
            <button type="button" className="btn btn-secondary inline-flex items-center gap-1.5" onClick={copy}>
              <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy details'}
            </button>
          )}
          {phase === 'timeout' && (
            <button type="button" className="btn btn-secondary inline-flex items-center gap-1.5" onClick={() => start(jobId.current, null)}>
              <RefreshCw className="w-3.5 h-3.5" /> Keep waiting
            </button>
          )}
          {(phase === 'success' || phase === 'failed' || phase === 'timeout') && (
            <button type="button" className="btn btn-primary" onClick={close} autoFocus>Close</button>
          )}
        </div>
      </div>
    </div>
  );
}
