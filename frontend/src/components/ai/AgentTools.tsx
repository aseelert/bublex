/**
 * Choose which Bublex MCP tools the assistant may use: a preset (Small model, Everything, Daily work, Read only) or
 * your own ticks (Custom). No hard limit in either scope.
 *  - local (the built-in Ollama): Small model by default (25 day-to-day tools and the two wiki tools); above 27 a
 *    warning says that small local models pick worse, larger ones cope.
 *  - external (Claude, ChatGPT, Bob): Everything by default.
 * Anything that is not a plain read, deletes included, still waits for the confirmation card.
 */
import { useEffect, useMemo, useState } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import { getAgentTools, setAgentToolPreset, setAgentTools } from '../../services/api/agent.api';
import type { AgentToolInfo, AgentToolPreset, ToolScope } from '../../services/api/agent.api';
import { localToolWarning, normalizeToolName, toggleTool, tokenLabel } from '../../utils/agent/agentFormat';

const KIND_STYLE: Record<AgentToolInfo['kind'], string> = {
  read: 'bg-apple-gray-100 text-apple-gray-600',
  write: 'bg-amber-50 text-amber-700',
  delete: 'bg-red-50 text-red-700',
};

export default function AgentTools({ onChanged }: { onChanged: () => void }) {
  const [scope, setScope] = useState<ToolScope>('local');
  const [tools, setTools] = useState<AgentToolInfo[]>([]);
  const [tokenHint, setTokenHint] = useState<number | null>(12000);
  const [preset, setPreset] = useState<string>('small');
  const [presets, setPresets] = useState<AgentToolPreset[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const load = async (which: ToolScope = scope) => {
    const catalog = await getAgentTools(which);
    setTools(catalog.tools);
    setTokenHint(catalog.token_hint ?? null);
    setPreset(catalog.preset ?? 'custom');
    setPresets(catalog.presets ?? []);
    const chosen = catalog.tools.filter((t) => t.selected).map((t) => t.name);
    setSelected(chosen);
    setSaved(chosen);
  };
  useEffect(() => { setMessage(null); void load(scope); }, [scope]);  // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const list = q ? tools.filter((t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q)) : tools;
    return list;
  }, [tools, filter]);
  const dirty = selected.length !== saved.length || selected.some((n) => !saved.includes(n));
  const tokens = useMemo(() => tools.filter((t) => selected.includes(t.name)).reduce((sum, t) => sum + (t.tokens ?? 0), 0), [tools, selected]);
  const warning = localToolWarning(tokens, tokenHint);
  const shownPreset = dirty ? 'custom' : preset;

  const save = async (value: string[] | null) => {
    setMessage(null);
    try {
      await setAgentTools(value, scope);
      await load(scope);
      onChanged();
      setMessage(value === null ? 'Back to the default set.' : 'Saved.');
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } };
      setMessage(String(err.response?.data?.detail ?? 'Could not save'));
    }
  };

  const applyPreset = async (p: AgentToolPreset) => {
    setMessage(null);
    try {
      await setAgentToolPreset(p.key, scope);
      await load(scope);
      onChanged();
      setMessage(`${p.label}: ${p.count} tools.`);
    } catch (e: unknown) {
      const err = e as { response?: { data?: { detail?: string } } };
      setMessage(String(err.response?.data?.detail ?? 'Could not save'));
    }
  };

  return (
    <section className="bx-tools">
      <div className="mb-1 flex items-baseline justify-between">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-apple-gray-500">Tools</h4>
        <span className={`text-xs ${warning ? 'font-medium text-amber-700' : 'text-apple-gray-500'}`}>{`${selected.length} of ${tools.length} selected · ${tokenLabel(tokens)}`}</span>
      </div>
      <div className="mb-2 inline-flex rounded-lg bg-apple-gray-100 p-0.5 text-[11px]" role="tablist" aria-label="Which models">
        {([['local', 'Local model (Ollama)'], ['external', 'Claude, ChatGPT, Bob']] as const).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={scope === key} onClick={() => setScope(key)} className={`rounded-md px-2.5 py-1 font-medium transition-colors ${scope === key ? 'bg-surface text-apple-gray-900 shadow-sm' : 'text-apple-gray-500 hover:text-apple-gray-800'}`}>{label}</button>
        ))}
      </div>
      <p className="mb-2 text-xs text-apple-gray-500">
        {scope === 'local'
          ? 'Pick a preset or tick the tools yourself. Small model suits small local models best; with a larger model, use Daily work or Everything. The more tools, the longer each message to the model.'
          : 'Claude, ChatGPT and Bob use every tool by default. Pick a smaller preset or untick the ones you do not want them to use.'}{' '}
        Anything that changes data (write, delete) always waits for your Confirm.
      </p>
      {presets.length > 0 && (
        <div className="bx-tool-presets mb-2 grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-1.5" role="radiogroup" aria-label="Tool preset" data-testid="agent-tool-presets">
          {presets.map((p) => {
            const on = shownPreset === p.key;
            return (
              <button key={p.key} type="button" role="radio" aria-checked={on} onClick={() => { if (!on) void applyPreset(p); }}
                title={`${p.description} ${p.count} tools${p.tokens ? `, ${tokenLabel(p.tokens)}` : ''}.`} data-testid={`agent-tool-preset-${p.key}`}
                className={`bx-tool-preset min-w-0 rounded-lg px-2 py-1.5 text-left text-[11px] ${on ? 'is-active bg-orange-50 ring-2 ring-orange-400' : 'bg-apple-gray-100 hover:bg-apple-gray-200'}`}>
                <span className="block truncate font-semibold text-apple-gray-900">{p.label}</span>
                <span className="block truncate text-apple-gray-500">{p.count} tools{p.tokens ? ` · ${tokenLabel(p.tokens).replace(' tokens', '')}` : ''}</span>
              </button>
            );
          })}
          <button type="button" role="radio" aria-checked={shownPreset === 'custom'} data-testid="agent-tool-preset-custom"
            title="Your own choice: tick or untick any tool below, then Save tools"
            onClick={() => setMessage('Tick or untick tools below, then Save tools.')}
            className={`bx-tool-preset min-w-0 rounded-lg px-2 py-1.5 text-left text-[11px] ${shownPreset === 'custom' ? 'is-active bg-orange-50 ring-2 ring-orange-400' : 'bg-apple-gray-100 hover:bg-apple-gray-200'}`}>
            <span className="flex items-center gap-1 truncate font-semibold text-apple-gray-900"><SlidersHorizontal className="h-3 w-3 shrink-0" aria-hidden="true" />Custom</span>
            <span className="block truncate text-apple-gray-500">{shownPreset === 'custom' ? `${selected.length} tools` : 'Your own ticks'}</span>
          </button>
        </div>
      )}
      {warning && <p className="bx-tool-warning mb-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800" role="status">{warning}</p>}
      <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Filter ${tools.length} tools…`} className="mb-2 w-full rounded-lg border border-apple-gray-200 bg-apple-gray-50 px-2.5 py-1.5 text-xs focus:border-orange-400 focus:bg-surface focus:outline-none" />
      <ul className="max-h-80 divide-y divide-apple-gray-100 overflow-y-auto rounded-xl border border-apple-gray-200">
        {shown.map((t) => {
          const checked = selected.includes(t.name);
          return (
            <li key={t.name}>
              <label className="flex items-start gap-2 px-2 py-1 text-xs hover:bg-apple-gray-50" title={t.description}>
                <input type="checkbox" className="mt-0.5" checked={checked} onChange={() => setSelected(toggleTool(selected, t.name, null))} />
                <span className="min-w-0 flex-1">
                  <span className="font-mono text-[11px] text-apple-gray-900">{normalizeToolName(t.name).replace('bublex_', '')}</span>
                  <span className="block truncate text-[11px] text-apple-gray-500">{t.description}</span>
                </span>
                <span className={`shrink-0 rounded px-1.5 text-[10px] ${KIND_STYLE[t.kind]}`}>{t.kind === 'read' ? 'read' : `${t.kind} · asks first`}</span>
              </label>
            </li>
          );
        })}
        {shown.length === 0 && <li className="px-2 py-3 text-xs text-apple-gray-500">No tool matches.</li>}
      </ul>
      <div className="mt-2 flex items-center gap-2">
        <button disabled={!dirty || selected.length === 0} onClick={() => void save(selected)} className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs text-white hover:bg-orange-700 disabled:opacity-40">Save tools</button>
        <button onClick={() => void save(null)} className="rounded-lg border border-apple-gray-200 px-3 py-1.5 text-xs">{scope === 'local' ? 'Restore default' : 'Use all tools'}</button>
        {message && <span className="text-xs text-apple-gray-600">{message}</span>}
      </div>
    </section>
  );
}
