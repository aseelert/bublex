import { useEffect, useState } from 'react';
import { ArrowUpCircle, Copy, GitBranch, RefreshCw } from 'lucide-react';
import { getUpdateCheck, runUpdateCheck, type UpdateCheck } from '../../../services/api';
import { UpdateNowPanel } from './UpdateNowPanel';
import { isPackagedInstall, stepsText, updateHeadline } from '../../../utils/updates/updateCheck';

const TONE: Record<string, string> = {
  ok: 'bg-success-light border-success text-success-dark',
  info: 'bg-info-light border-info text-blue-900',
  warn: 'bg-warning-light border-warning text-warning-dark',
  muted: 'bg-surface border-apple-gray-200 text-apple-gray-700',
};

/** Settings → Admin: is this version behind origin/main? Shows what changed and the update steps. Only tells, never updates. */
export function UpdateCheckCard() {
  const [update, setUpdate] = useState<UpdateCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getUpdateCheck().then(setUpdate).catch(() => setError('The update status could not be loaded.'));
  }, []);

  const check = async () => {
    setBusy(true);
    setError(null);
    try {
      setUpdate(await runUpdateCheck());
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof detail === 'string' ? detail : 'The check failed.');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!update) return;
    try {
      await navigator.clipboard.writeText(stepsText(update.steps, update.commands));
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable: the steps stay visible */
    }
  };

  if (!update) return error ? <p className="text-xs text-error-dark">{error}</p> : null;
  const headline = updateHeadline(update);
  const off = update.status === 'disabled';
  const showCompare = update.status === 'behind' || update.status === 'restart_needed';

  return (
    <div className="bz-update space-y-3" data-testid="update-check">
      <div>
        <h3 id="sc-updates" className="text-lg font-semibold text-apple-gray-900 flex items-center gap-2">
          <ArrowUpCircle className="w-5 h-5 text-primary" /> Updates
        </h3>
        <p className="text-xs text-apple-gray-500">
          {update.install_method === 'docker'
            ? <>Compares the running version with the newest Bublex release. A container is updated from outside, on the machine that runs it, in the folder with the compose file: <code>{update.commands?.[0] ?? 'docker compose pull && docker compose up -d'}</code></>
            : update.install_method === 'homebrew'
            ? <>Compares the running version with the newest Bublex release. Update a Homebrew install in the terminal with <code>bublex upgrade</code>.</>
            : <>Compares the running version with the <code>main</code> branch of the git remote. The check itself never pulls or restarts; "Update now" does that only after you confirm.</>}
        </p>
      </div>
      <div className={`bz-update-tile bz-tone-${headline.tone} rounded-lg border p-3 text-sm ${TONE[headline.tone]}`}>
        <div>{headline.text}</div>
        {update.checked_at && <div className="text-[11px] opacity-70 mt-0.5">Last checked {new Date(update.checked_at).toLocaleString()}</div>}
        <div className="flex items-center gap-2 mt-2 text-[11px]">
          <GitBranch className="w-3 h-3" /> Running {isPackagedInstall(update.install_method)
            ? <span className="font-mono">{update.running_version ?? '?'}</span>
            : <><span className="font-mono">{update.running_commit ?? '?'}</span> on <span className="font-mono">{update.running_branch ?? '?'}</span></>}
        </div>
      </div>
      <button
        type="button"
        onClick={check}
        disabled={busy || off}
        title={off ? 'Switch on "Update check" under Features first' : isPackagedInstall(update.install_method) ? 'Look for a newer release' : 'git fetch origin main and compare'}
        className="bz-check-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-primary text-white text-xs font-medium hover:bg-primary-hover disabled:opacity-50"
      >
        <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} /> {busy ? 'Checking…' : 'Check now'}
      </button>
      {error && <p className="text-xs text-error-dark">{error}</p>}

      <UpdateNowPanel visible={showCompare} />

      {showCompare && (
        <div className="bz-update-more rounded-lg border border-apple-gray-200 bg-surface p-3 space-y-3 text-xs">
          {update.changelog_titles.length > 0 && (
            <div>
              <div className="font-semibold text-apple-gray-700 mb-1">What is new (changelog)</div>
              <ul className="list-disc pl-4 space-y-0.5 text-apple-gray-800">
                {update.changelog_titles.map((t) => <li key={t}>{t}</li>)}
              </ul>
            </div>
          )}
          {update.commits.length > 0 && (
            <div>
              <div className="font-semibold text-apple-gray-700 mb-1">{isPackagedInstall(update.install_method) ? `New releases (${update.behind_count})` : `Commits you do not run yet (${update.behind_count})`}</div>
              <ul className="space-y-0.5">
                {update.commits.map((c) => (
                  <li key={c.sha}><span className="font-mono text-apple-gray-500">{c.sha}</span> {c.subject}</li>
                ))}
              </ul>
            </div>
          )}
          <div>
            <div className="flex items-center justify-between mb-1">
              <span className="font-semibold text-apple-gray-700">To update</span>
              <button type="button" onClick={copy} className="inline-flex items-center gap-1 text-primary hover:underline">
                <Copy className="w-3 h-3" /> {copied ? 'Copied' : 'Copy the commands'}
              </button>
            </div>
            <ol className="bz-code list-decimal pl-4 space-y-0.5 font-mono text-apple-gray-800">
              {update.steps.map((s) => <li key={s}>{s}</li>)}
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
