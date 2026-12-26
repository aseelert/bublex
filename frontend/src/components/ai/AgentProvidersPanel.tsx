/**
 * External models for My AI Bubbler and the AI features: the local Ollama line, the Claude /
 * ChatGPT providers (any https API) with test, edit and remove, the Bob Shell card, and the form
 * to add or edit a provider. Shown in the Bubbler's settings and in Settings > AI & prompts.
 * Every save announces itself with the window event `agent-providers-changed`, so the other place
 * (and the "Models per feature" card) reload.
 */
import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { deleteAgentProvider, discoverAgentModels, saveAgentProvider, testAgentProvider } from '../../services/api/agent.api';
import type { AgentStatus, ProviderKind } from '../../services/api/agent.api';
import { DEFAULT_URL, defaultUrlFor } from '../../utils/agent/agentFormat';
import BobPanel from './BobPanel';
import BxSelect from '../common/BxSelect';
import { useUnsavedForm } from '../../hooks/useUnsavedInput';

export const AGENT_PROVIDERS_CHANGED = 'agent-providers-changed';

export default function AgentProvidersPanel({ status, onChanged: onChangedProp }: { status: AgentStatus; onChanged: () => void }) {
  const onChanged = () => { onChangedProp(); window.dispatchEvent(new Event(AGENT_PROVIDERS_CHANGED)); };
  const blank = { id: undefined as string | undefined, name: '', kind: 'openai' as ProviderKind, base_url: DEFAULT_URL.openai, model: '', api_key: '' };
  const [form, setForm] = useState(blank);
  useUnsavedForm(form.id ?? 'new', form, true);
  const [message, setMessage] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, string>>({});
  const [models, setModels] = useState<string[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [discoverNote, setDiscoverNote] = useState<string | null>(null);

  // Claude and OpenAI-compatible servers: any https URL (or http on localhost); Bob has its own card.
  const presets: Record<string, Partial<typeof blank>> = {
    'Claude (Anthropic API)': { name: 'Claude', kind: 'anthropic', base_url: DEFAULT_URL.anthropic, model: '' },
    'ChatGPT / OpenAI-compatible (OpenAI API)': { name: 'ChatGPT', kind: 'openai', base_url: DEFAULT_URL.openai, model: '' },
  };
  const applyPreset = (p: Partial<typeof blank>) => { setForm({ ...form, ...p }); setModels([]); setDiscoverNote(null); };

  const discover = async () => {
    setDiscovering(true);
    setDiscoverNote(null);
    try {
      const found = await discoverAgentModels(form.id && !form.api_key ? { provider_id: form.id, kind: form.kind, base_url: form.base_url } : { kind: form.kind, base_url: form.base_url, api_key: form.api_key || undefined });
      setModels(found);
      setDiscoverNote(found.length ? `${found.length} models found. Pick one below.` : 'The server returned no models. Type the model name instead.');
      if (found.length && !found.includes(form.model)) setForm((f) => ({ ...f, model: found[0] }));
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } };
      setDiscoverNote(String(err.response?.data?.detail ?? 'Model discovery failed'));
    } finally {
      setDiscovering(false);
    }
  };

  const save = async () => {
    setMessage(null);
    try {
      await saveAgentProvider({ ...form, api_key: form.api_key || undefined });
      setForm(blank);
      onChanged();
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } };
      setMessage(String(err.response?.data?.detail ?? 'Could not save'));
    }
  };

  return (
    <>
      <section>
        <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-apple-gray-500">Models</h4>
        <ul className="space-y-2">
          <li className="rounded-xl border border-apple-gray-200 bg-surface p-3 text-xs shadow-sm">
            <div className="flex items-center justify-between"><span className="font-medium">Local Ollama</span><span className={status.local.connected ? 'text-emerald-600' : 'text-apple-gray-500'}>{status.local.connected ? 'connected' : 'not reachable'}</span></div>
            <div className="mt-1 text-apple-gray-500">Default model: {status.local.model}. Nothing leaves this computer.</div>
          </li>
          {status.providers.filter((p) => p.kind !== 'bob').map((p) => (
            <li key={p.id} className="rounded-xl border border-apple-gray-200 bg-surface p-3 text-xs shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{p.name} <span className="font-normal text-apple-gray-500">· {p.kind} · {p.model}</span></span>
                <span className="flex gap-2">
                  <button className="text-orange-600 hover:underline" onClick={async () => { setTests((t) => ({ ...t, [p.id]: 'testing…' })); const r = await testAgentProvider(p.id).catch((e) => ({ ok: false, message: String(e?.response?.data?.detail ?? e.message) })); setTests((t) => ({ ...t, [p.id]: `${r.ok ? 'OK' : 'Failed'}: ${r.message}` })); }}>Test</button>
                  <button className="text-apple-gray-600 hover:underline" onClick={() => setForm({ id: p.id, name: p.name, kind: p.kind, base_url: p.base_url || '', model: p.model, api_key: '' })}>Edit</button>
                  <button aria-label={`Remove ${p.name}`} className="text-red-600" onClick={async () => { await deleteAgentProvider(p.id); onChanged(); }}><Trash2 className="h-3.5 w-3.5" /></button>
                </span>
              </div>
              <div className="mt-1 truncate text-apple-gray-500">{p.base_url} · key {p.has_key ? 'stored' : 'none'}</div>
              {tests[p.id] && <div className="mt-1 text-apple-gray-700">{tests[p.id]}</div>}
            </li>
          ))}
        </ul>
      </section>

      <section className="bx-bob">
        <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-apple-gray-500">Bob Shell</h4>
        <BobPanel provider={status.providers.find((p) => p.kind === 'bob')} onChanged={onChanged} />
      </section>

      <section className="rounded-xl border border-apple-gray-200 bg-apple-gray-50/60 p-3.5">
        <h4 className="mb-2 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-apple-gray-500"><Plus className="h-3.5 w-3.5" />{form.id ? 'Edit provider' : 'Add a provider'}</h4>
        <div className="mb-2 flex flex-wrap gap-1">
          {Object.entries(presets).map(([label, p]) => (
            <button key={label} onClick={() => applyPreset(p)} className="rounded-full border border-apple-gray-200 px-2 py-0.5 text-[11px] text-apple-gray-700 hover:bg-apple-gray-50">{label}</button>
          ))}
        </div>
        <div className="space-y-2 text-xs">
          <label className="block">Name<input className="mt-0.5 w-full rounded-lg border border-apple-gray-200 bg-surface px-2.5 py-1.5 focus:border-orange-400 focus:outline-none" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="block">Type
            <BxSelect className="mt-0.5 w-full rounded-lg border border-apple-gray-200 bg-surface px-2.5 py-1.5 focus:border-orange-400 focus:outline-none" value={form.kind} onChange={(e) => { const kind = e.target.value as ProviderKind; setForm({ ...form, kind, base_url: defaultUrlFor(kind, form.base_url) }); setModels([]); }}>
              <option value="openai">ChatGPT, Codex and other OpenAI-compatible servers</option>
              <option value="anthropic">Claude (Anthropic)</option>
            </BxSelect>
          </label>
          <label className="block">URL<input className="mt-0.5 w-full rounded-lg border border-apple-gray-200 bg-surface px-2.5 py-1.5 focus:border-orange-400 focus:outline-none" value={form.base_url} onChange={(e) => setForm({ ...form, base_url: e.target.value })} placeholder={DEFAULT_URL[form.kind] ?? ''} data-suggest />
            {DEFAULT_URL[form.kind] && <span className="mt-0.5 block text-[11px] text-apple-gray-500">Any https URL works (a proxy, or http://localhost for a local server).</span>}
          </label>
          <label className="block">API key<input type="password" autoComplete="off" className="mt-0.5 w-full rounded-lg border border-apple-gray-200 bg-surface px-2.5 py-1.5 focus:border-orange-400 focus:outline-none" value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value })} placeholder={form.id ? 'leave empty to keep the stored key' : ''} /></label>
          <div>
            <div className="flex items-end justify-between gap-2">
              <span>Model</span>
              <button type="button" onClick={() => void discover()} disabled={discovering || (!form.api_key && !form.id)} title={!form.api_key && !form.id ? 'Enter the API key first' : 'Ask the server which models it offers'} className="rounded-md border border-apple-gray-200 bg-surface px-2 py-0.5 text-[11px] text-orange-700 hover:bg-orange-50 disabled:opacity-40">{discovering ? 'Discovering…' : 'Discover models'}</button>
            </div>
            {models.length > 0 ? (
              <BxSelect className="mt-0.5 w-full rounded-lg border border-apple-gray-200 bg-surface px-2.5 py-1.5 focus:border-orange-400 focus:outline-none" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })}>
                {!models.includes(form.model) && form.model && <option value={form.model}>{form.model}</option>}
                {models.map((m) => <option key={m} value={m}>{m}</option>)}
              </BxSelect>
            ) : (
              <input className="mt-0.5 w-full rounded-lg border border-apple-gray-200 bg-surface px-2.5 py-1.5 focus:border-orange-400 focus:outline-none" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Discover, or type the model name" />
            )}
            {discoverNote && <span className="mt-0.5 block text-[11px] text-apple-gray-600">{discoverNote}</span>}
          </div>
          
          <p className="text-apple-gray-500">The key is stored on this computer only (file with owner-only access, not in the database or backups) and never shown again. The provider receives your question and the notes the assistant reads.</p>
          {message && <p className="text-red-600">{message}</p>}
          <div className="flex gap-2">
            <button onClick={() => void save()} className="rounded-lg bg-orange-600 px-3 py-1.5 text-white hover:bg-orange-700">Save</button>
            {form.id && <button onClick={() => setForm(blank)} className="rounded-lg border border-apple-gray-200 px-3 py-1.5">Cancel</button>}
          </div>
        </div>
      </section>

    </>
  );
}
