/**
 * Sponsorship Settings Section
 * ============================
 *
 * The plan of this installation (free or sponsor), the note count against the free limit of this database, and
 * the sponsor token: paste one, remove it, and choose whether Bublex may fetch a fresh one by itself. The token
 * is checked on this computer; it is never shown again after it was stored.
 */
import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Heart, RefreshCw, Trash2 } from 'lucide-react';
import { SectionHeader } from './SectionHeader';
import {
  getSponsorStatus,
  refreshSponsorToken,
  removeSponsorToken,
  saveSponsorToken,
  setSponsorAutoRefresh,
  type SponsorStatus,
} from '../../../services/api/sponsor.api';
import { formatDay, limitReason, sponsorPill, sponsorValidity, usagePercent } from '../../../utils/sponsor';
import ModalDialog from '../../common/ModalDialog';
import AiBubbles from '../../common/AiBubbles';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

interface SponsorshipSectionProps {
  onMessage: (message: { type: 'success' | 'error'; text: string }) => void;
}

const DESCRIPTION = 'Bublex is free with every feature. Without a sponsorship a database holds a limited number of notes; a sponsor token lifts that limit.';

function errorText(error: unknown, fallback: string): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' && detail ? detail : fallback;
}

export function SponsorshipSection({ onMessage }: SponsorshipSectionProps) {
  const [status, setStatus] = useState<SponsorStatus | null>(null);
  const [token, setToken] = useState('');
  useUnsavedInput(!!token.trim());
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const load = useCallback(async () => {
    try {
      setStatus(await getSponsorStatus());
    } catch (error) {
      console.error('Failed to load the sponsorship status:', error);
      onMessage({ type: 'error', text: 'Failed to load the sponsorship status.' });
    }
  }, [onMessage]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (work: () => Promise<SponsorStatus>, done: string, failed: string) => {
    setBusy(true);
    setProblem(null);
    try {
      setStatus(await work());
      onMessage({ type: 'success', text: done });
      return true;
    } catch (error) {
      setProblem(errorText(error, failed));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!token.trim()) return;
    if (await run(() => saveSponsorToken(token), 'Sponsor token stored. Thank you for supporting Bublex.', 'The token could not be stored.')) setToken('');
  };

  if (!status) {
    return (
      <div className="space-y-6">
        <SectionHeader title="Sponsorship" description={DESCRIPTION} />
        <AiBubbles variant="field" label="Loading the sponsorship status" />
      </div>
    );
  }

  const pill = sponsorPill(status);
  const card = 'bx-cs-card bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5';
  const percent = usagePercent(status);
  const reason = limitReason(status);
  const fromEnv = status.token_source === 'env';
  const hasToken = status.state !== 'none';

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Sponsorship"
        badge={
          <span className={`bx-cs-pill ${pill.tone === 'on' ? 'is-on' : 'is-off'}`} data-testid="sponsor-pill">
            <span className="bx-cs-dot" />
            {pill.text}
          </span>
        }
        description={DESCRIPTION}
        actions={
          <a href={status.sponsor_page} target="_blank" rel="noreferrer" className="flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors">
            <Heart className="w-4 h-4" /> Become a sponsor
          </a>
        }
      />

      <div className="bx-cs-board space-y-6">
        <div className={`${card} bx-cs-c7`} data-testid="sponsor-plan">
          <h3 id="sc-your-plan" className="bx-cs-h3 text-base font-semibold text-apple-gray-900 mb-3">Your plan</h3>
          <div className="bx-cs-row bx-cs-kv">
            <div>
              <p className="text-sm font-medium text-apple-gray-700">{status.unlimited ? status.plan_label : 'Free plan'}</p>
              <p className="text-xs text-apple-gray-500">{sponsorValidity(status)}</p>
            </div>
            {status.licensed_to && <span className="bx-cs-chip" title="The GitHub user this token was made for">Licensed to {status.licensed_to}</span>}
          </div>
          <div className="bx-cs-row bx-cs-stack">
            <div className="flex items-baseline justify-between gap-4">
              <p className="text-sm font-medium text-apple-gray-700">Notes in this database</p>
              <p className="text-sm text-apple-gray-800 tabular-nums" data-testid="sponsor-count">
                {status.unlimited ? `${status.note_count}, no limit` : `${status.note_count} of ${status.free_limit}`}
              </p>
            </div>
            {!status.unlimited && (
              <div className="mt-2 h-2 rounded-full bg-apple-gray-100 overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={status.free_limit} aria-valuenow={Math.min(status.note_count, status.free_limit)} aria-label="Notes used of the free limit">
                <div className={`h-full rounded-full ${percent >= 100 ? 'bg-error' : percent >= 80 ? 'bg-warning' : 'bg-apple-blue-600'}`} style={{ width: `${percent}%` }} />
              </div>
            )}
            <p className="mt-2 text-xs text-apple-gray-500">
              Archived notes count. {status.unlimited
                ? `Without a sponsorship this database would hold up to ${status.free_limit} notes.`
                : status.limit_reached
                  ? 'The limit is reached: new notes cannot be added. Everything you have stays readable and editable; deleting notes frees room.'
                  : `Room for ${status.remaining} more. Deleting notes frees room.`}
              {reason ? ` ${reason}` : ''}
            </p>
          </div>
        </div>

        <div className={`${card} bx-cs-c5`}>
          <h3 id="sc-sponsor-token" className="bx-cs-h3 text-base font-semibold text-apple-gray-900 mb-3">Sponsor token</h3>
          {fromEnv ? (
            <p className="text-sm text-apple-gray-700">The token of this installation is set with the environment variable <code>BUBLEX_SPONSOR_TOKEN</code>. Change it there and restart Bublex.</p>
          ) : (
            <>
              <label htmlFor="sponsor-token" className="block text-sm font-medium text-apple-gray-700 mb-1">{hasToken ? 'Replace the token' : 'Paste your token'}</label>
              <textarea
                id="sponsor-token"
                value={token}
                onChange={(e) => { setToken(e.target.value); setProblem(null); }}
                rows={3}
                spellCheck={false}
                autoComplete="off"
                placeholder="The token you received as a sponsor"
                className="w-full rounded-lg border border-apple-gray-300 bg-surface px-3 py-2 text-xs font-mono text-apple-gray-800 break-all"
              />
              {problem && <p className="mt-2 text-sm text-error-dark" role="alert">{problem}</p>}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" onClick={save} disabled={busy || !token.trim()} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed">
                  {busy ? <AiBubbles /> : null} Save token
                </button>
                {hasToken && (
                  <button type="button" onClick={() => setConfirmRemove(true)} disabled={busy} className="bx-cs-soft inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200 disabled:opacity-50">
                    <Trash2 className="w-4 h-4" /> Remove token
                  </button>
                )}
              </div>
              {status.token_page && (
                <p className="mt-3 text-sm text-apple-gray-700">
                  No token yet?{' '}
                  <a href={status.token_page} target="_blank" rel="noreferrer" className="text-apple-blue-600 hover:underline inline-flex items-center gap-1" data-testid="sponsor-get-token">
                    Get your token <ExternalLink className="w-3 h-3" />
                  </a>{' '}
                  Sign in there with the GitHub account you sponsor with.
                </p>
              )}
              <p className="mt-3 text-xs text-apple-gray-500">The token is checked on this computer and kept outside the database, so a backup or an export never contains it. It is not shown again after saving.</p>
            </>
          )}
        </div>

        <div className={`${card} bx-cs-c7`}>
          <h3 id="sc-token-refresh" className="bx-cs-h3 text-base font-semibold text-apple-gray-900 mb-3">Keeping the token current</h3>
          <div className="bx-cs-row flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-apple-gray-700">Fetch a fresh token automatically</p>
              <p className="text-xs text-apple-gray-500">
                A monthly token ends after about 40 days. When this is on, Bublex asks the token page for a fresh one every few weeks and sends only the token, never notes or other data. Off: paste a new token yourself.
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={status.auto_refresh}
              aria-label="Fetch a fresh token automatically"
              disabled={busy}
              onClick={() => run(() => setSponsorAutoRefresh(!status.auto_refresh), status.auto_refresh ? 'Automatic refresh switched off.' : 'Automatic refresh switched on.', 'The setting could not be changed.')}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${status.auto_refresh ? 'bg-apple-blue-600' : 'bg-apple-gray-300'}`}
            >
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${status.auto_refresh ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
          </div>
          <div className="bx-cs-row bx-cs-kv">
            <div>
              <p className="text-sm font-medium text-apple-gray-700">Token page</p>
              <p className="text-xs text-apple-gray-500">
                {status.token_page
                  ? status.last_refresh?.at
                    ? `Last asked on ${formatDay(status.last_refresh.at)}: ${status.last_refresh.result === 'ok' ? 'fresh token received' : status.last_refresh.result === 'denied' ? 'the sponsorship has ended' : 'not reachable'}.`
                    : 'Not asked yet.'
                  : 'No token page is set up yet, so Bublex contacts nothing. A new token is pasted by hand.'}
              </p>
            </div>
            {status.token_page ? (
              <a href={status.token_page} target="_blank" rel="noreferrer" className="bx-cs-chip inline-flex items-center gap-1">Open <ExternalLink className="w-3 h-3" /></a>
            ) : (
              <span className="bx-cs-chip">Not set up</span>
            )}
          </div>
          {status.token_page && status.renews && !fromEnv && (
            <button type="button" disabled={busy} onClick={() => run(refreshSponsorToken, 'Asked the token page.', 'The token page could not be asked.')} className="bx-cs-soft mt-3 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200 disabled:opacity-50">
              <RefreshCw className="w-4 h-4" /> Fetch a fresh token now
            </button>
          )}
        </div>
      </div>

      {confirmRemove && (
        <ModalDialog
          title="Remove the sponsor token?"
          message={'This installation goes back to the free plan. No note is removed; new notes can only be added while the database is below the free limit.\n\nYou can paste the token again at any time.'}
          confirmLabel="Remove token"
          cancelLabel="Keep it"
          onCancel={() => setConfirmRemove(false)}
          onConfirm={() => {
            setConfirmRemove(false);
            run(removeSponsorToken, 'Sponsor token removed.', 'The token could not be removed.');
          }}
        />
      )}
    </div>
  );
}

export default SponsorshipSection;
