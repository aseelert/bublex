import { useCallback, useEffect, useState } from 'react';
import { getAgentStatus } from '../../../services/api/agent.api';
import type { AgentStatus } from '../../../services/api/agent.api';
import AgentProvidersPanel, { AGENT_PROVIDERS_CHANGED } from '../../ai/AgentProvidersPanel';

/**
 * Settings > AI & prompts: the external providers (Claude and ChatGPT through their own APIs,
 * Bob Shell) with their keys and models. The same panel as in My AI Bubbler's settings; both
 * stay in step through the `agent-providers-changed` event.
 */
export function AgentProvidersCard() {
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    try { setStatus(await getAgentStatus()); setFailed(false); } catch { setFailed(true); }
  }, []);

  useEffect(() => {
    void load();
    window.addEventListener(AGENT_PROVIDERS_CHANGED, load);
    return () => window.removeEventListener(AGENT_PROVIDERS_CHANGED, load);
  }, [load]);

  return (
    <div className="bz-card bz-ai-providers bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5" data-testid="agent-providers-card">
      <div className="bz-card-h"><h3 id="sc-external-providers" className="text-base font-semibold text-apple-gray-900">External AI providers</h3></div>
      <p className="bz-sub text-xs text-apple-gray-500 mb-3">
        Claude, ChatGPT or any OpenAI-compatible server (your own API key) and Bob Shell. My AI Bubbler and the
        features below can use them; keys stay on this computer. The same settings are in the Bubbler's settings.
      </p>
      {failed && !status && <p className="text-sm text-red-600">The provider settings could not be loaded.</p>}
      {!status && !failed && <p className="text-sm text-apple-gray-500">Loading…</p>}
      {status && (
        <div className="bx-settings bx-providers grid items-start gap-4 text-sm lg:grid-cols-2">
          <AgentProvidersPanel status={status} onChanged={() => { /* the event reloads this card */ }} />
        </div>
      )}
    </div>
  );
}
