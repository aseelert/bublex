import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getFeatureFlags, setFeatureFlag, type FeatureFlag } from '../../../services/api/admin.api';
import { featuresLink } from '../../../utils/settings/featuresLink';
import { AI_SWITCHES_ANCHOR, AI_SWITCH_KEYS, firstSentence } from '../../../utils/settings/aiSwitchesLink';

/** What a dependent switch says while AI is off. Pure, for tests. */
export function aiSwitchHint(key: string, aiOn: boolean): string | null {
  if (aiOn || key === 'ai') return null;
  return 'No effect while AI is off. Switch AI on first.';
}

/**
 * Settings → AI, tab Models (the default tab), top: "AI on or off". The three AI switches of Settings → Admin → Features
 * (`ai`, `vector_store`, `ai_external_features`), the same feature flags through the same API: a change here is a
 * change there. Search by meaning and external models need AI, so they are shown disabled while it is off.
 * Every greyed AI control leads here while AI is off (`/settings?section=ai&anchor=ai-switches`, aiSwitchesLink). The
 * heading id is AI_SWITCHES_CARD_ID, written out so the "Find a setting" test finds it.
 */
export function AiSwitchesCard() {
  const [flags, setFlags] = useState<FeatureFlag[] | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reconnectKey, setReconnectKey] = useState<string | null>(null);

  const load = useCallback(() => {
    getFeatureFlags()
      .then((all) => { setFlags(AI_SWITCH_KEYS.map((k) => all.find((f) => f.key === k)).filter((f): f is FeatureFlag => !!f)); setError(null); })
      .catch(() => setError('Could not load the switches. Is the backend running?'));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener('feature-flags-changed', load);
    return () => window.removeEventListener('feature-flags-changed', load);
  }, [load]);

  const toggle = async (flag: FeatureFlag) => {
    setBusyKey(flag.key);
    try {
      const updated = await setFeatureFlag(flag.key, !flag.enabled);
      setFlags((prev) => prev?.map((f) => (f.key === updated.key ? updated : f)) ?? prev);
      setReconnectKey((updated.mcp_tools ?? 0) > 0 ? updated.key : null);
      setError(null);
      window.dispatchEvent(new CustomEvent('feature-flags-changed'));
    } catch {
      setError('Could not change the switch.');
    } finally {
      setBusyKey(null);
    }
  };

  const aiOn = flags?.find((f) => f.key === 'ai')?.enabled ?? true;

  return (
    <div className="bz-card bz-ai-switches" id={AI_SWITCHES_ANCHOR} data-ai-exempt data-testid="ai-switches-card">
      <div className="bz-card-h">
        <h3 id="sc-ai-switches">AI on or off</h3>
        <Link to={featuresLink()} className="bz-ai-switches-all ml-auto text-sm font-medium text-primary hover:underline">All feature switches</Link>
      </div>
      <p className="bz-sub">
        The same switches as in Settings → Admin → Features. While AI is off, the AI Bubbler is hidden and the other AI
        buttons are greyed out; a click on one brings you here.
      </p>
      {error && <p className="bz-sub text-error-dark" role="alert">{error}</p>}
      {!flags && !error && <div className="bz-empty">Loading…</div>}
      {flags?.map((flag) => {
        const hint = aiSwitchHint(flag.key, aiOn);
        const blocked = hint !== null;
        const shownOn = flag.enabled && !blocked;
        return (
          <div key={flag.key} className={`bz-frow${blocked ? ' is-blocked' : ''}`} data-switch={flag.key}>
            <div className="bz-tx">
              <b>{flag.label}</b>
              <small title={flag.description}>{firstSentence(flag.description)}</small>
              {hint && <small id={`ai-switch-hint-${flag.key}`} className="bz-ai-switch-hint" data-testid={`ai-switch-hint-${flag.key}`}>{hint}</small>}
              {reconnectKey === flag.key && (
                <small className="bz-reconnect">Assistants read the tool list when they connect. Reconnect them (or start a new chat) to see this change.</small>
              )}
            </div>
            <span className={`bz-onoff ${shownOn ? 'on' : ''}`}>{flag.enabled ? 'On' : 'Off'}</span>
            <button
              type="button"
              role="switch"
              aria-checked={flag.enabled}
              aria-label={`${flag.label}: ${flag.enabled ? 'enabled' : 'disabled'}`}
              aria-describedby={hint ? `ai-switch-hint-${flag.key}` : undefined}
              disabled={busyKey === flag.key || blocked}
              title={hint ?? undefined}
              onClick={() => toggle(flag)}
              className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${shownOn ? 'bg-primary' : 'bg-apple-gray-300'}`}
            >
              <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${flag.enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
