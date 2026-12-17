/**
 * Choose which Bublex MCP tools the assistant may use.
 *  - local (the built-in Ollama): at most 27 (25 day-to-day tools and the two wiki tools), because more definitions make small local models pick the wrong tool.
 *  - external (Claude, ChatGPT, Bob): every tool by default, no limit.
 * Anything that is not a plain read, deletes included, still waits for the confirmation card.
 */
import { useEffect, useMemo, useState } from 'react';
import { getAgentTools, setAgentTools } from '../../services/api/agent.api';
import type { AgentToolInfo, ToolScope } from '../../services/api/agent.api';
import { normalizeToolName, toggleTool } from '../../utils/agent/agentFormat';

const KIND_STYLE: Record<AgentToolInfo['kind'], string> = {
  read: 'bg-apple-gray-100 text-apple-gray-600',
  write: 'bg-amber-50 text-amber-700',
  delete: 'bg-red-50 text-red-700',
};

export default function AgentTools({ onChanged }: { onChanged: () => void }) {
  const [scope, setScope] = useState<ToolScope>('local');
  const [tools, setTools] = useState<AgentToolInfo[]>([]);
  const [max, setMax] = useState<number | null>(27);
  const [selected, setSelected] = useState<string[]>([]);
  const [saved, setSaved] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const load = async (which: ToolScope = scope) => {
    const catalog = await getAgentTools(which);
    setTools(catalog.tools);
    setMax(catalog.max);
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
  const full = max !== null && selected.length >= max;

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

  return (
    <section className="bx-tools">
      <div className="mb-1 flex items-baseline justify-between">
        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-apple-gray-500">Tools</h4>
        <span className={`text-xs ${full ? 'font-medium text-amber-700' : 'text-apple-gray-500'}`}>{max === null ? `${selected.length} of ${tools.length} selected` : `${selected.length} of ${max} selected`}</span>
      </div>
      <div className="mb-2 inline-flex rounded-lg bg-apple-gray-100 p-0.5 text-[11px]" role="tablist" aria-label="Which models">
        {([['local', 'Local model (Ollama)'], ['external', 'Claude, ChatGPT, Bob']] as const).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={scope === key} onClick={() => setScope(key)} className={`rounded-md px-2.5 py-1 font-medium transition-colors ${scope === key ? 'bg-surface text-apple-gray-900 shadow-sm' : 'text-apple-gray-500 hover:text-apple-gray-800'}`}>{label}</button>
        ))}
      </div>
      <p className="mb-2 text-xs text-apple-gray-500">
        {scope === 'local'
          ? `Pick what the local model may use, up to ${max}: small local models choose worse the more tools they see.`
          : 'Claude, ChatGPT and Bob use every tool by default, there is no limit. Untick the ones you do not want them to use.'}{' '}
        Anything that changes data (write, delete) always waits for your Confirm.
      </p>
      <input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Filter ${tools.length} tools…`} className="mb-2 w-full rounded-lg border border-apple-gray-200 bg-apple-gray-50 px-2.5 py-1.5 text-xs focus:border-orange-400 focus:bg-surface focus:outline-none" />
      <ul className="max-h-80 divide-y divide-apple-gray-100 overflow-y-auto rounded-xl border border-apple-gray-200">
        {shown.map((t) => {
          const checked = selected.includes(t.name);
          const blocked = !checked && full;
          return (
            <li key={t.name}>
              <label className={`flex items-start gap-2 px-2 py-1 text-xs ${blocked ? 'opacity-40' : 'hover:bg-apple-gray-50'}`} title={t.description}>
                <input type="checkbox" className="mt-0.5" checked={checked} disabled={blocked} onChange={() => setSelected(toggleTool(selected, t.name, max))} />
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
