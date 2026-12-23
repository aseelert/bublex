/**
 * Bob (Bob Shell) settings: key import and the checks that tell the user what is missing.
 * Bob is a command line agent with its own MCP servers, so "connected" means: the `bob` command exists, the API key
 * is accepted, Bublex's MCP is installed in Bob's workspace and Bob can really call it.
 */
import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Minus, X } from 'lucide-react';
import { checkBob, getBobStatus, installBobMcp, saveAgentProvider } from '../../services/api/agent.api';
import type { AgentProvider, BobCheck, BobStatus } from '../../services/api/agent.api';
import { expiryLabel, parseBobKeyFile } from '../../utils/agent/agentFormat';
import { useUnsavedInput } from '../../hooks/useUnsavedInput';

/** File.text() is missing in some embedded browsers: fall back to FileReader. */
export function readFileText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file'));
    reader.readAsText(file);
  });
}

function Mark({ ok }: { ok: boolean | null }) {
  if (ok === null) return <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-apple-gray-100 text-apple-gray-400"><Minus className="h-3 w-3" /></span>;
  return ok
    ? <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-700"><Check className="h-3 w-3" /></span>
    : <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600"><X className="h-3 w-3" /></span>;
}

export default function BobPanel({ provider, onChanged }: { provider?: AgentProvider; onChanged: () => void }) {
  const [status, setStatus] = useState<BobStatus | null>(null);
  const [check, setCheck] = useState<BobCheck | null>(null);
  const [busy, setBusy] = useState<'' | 'install' | 'check' | 'save'>('');
  const [message, setMessage] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [expires, setExpires] = useState('');
  useUnsavedInput(!!key.trim(), true);
  const [dragging, setDragging] = useState(false);

  const load = useCallback(async () => { try { setStatus(await getBobStatus()); } catch { setStatus(null); } }, []);
  useEffect(() => { void load(); }, [load, provider?.has_key]);

  const detail = (e: unknown, fallback: string) => String((e as { response?: { data?: { detail?: string } } }).response?.data?.detail ?? fallback);

  const save = async (apikey: string, expiresAt?: string) => {
    setBusy('save'); setMessage(null);
    try {
      await saveAgentProvider({ name: 'Bob Shell', kind: 'bob', base_url: '', model: '', api_key: apikey, expires_at: expiresAt });
      setKey(''); setExpires(''); setCheck(null);
      onChanged(); await load();
      setMessage('Key saved on this computer.');
    } catch (e) { setMessage(detail(e, 'Could not save the key')); } finally { setBusy(''); }
  };

  const importFile = async (f: File | undefined | null) => {
    if (!f) return;
    let text = '';
    try { text = await readFileText(f); } catch { setMessage('The file could not be read.'); return; }
    const parsed = parseBobKeyFile(text);
    if (!parsed) { setMessage('That file does not look like a Bob key file (it needs an "apikey" field).'); return; }
    await save(parsed.apikey, parsed.expiresAt);
  };

  // Pasting the whole key file (the JSON text) into the key field fills the key and its expiry.
  const onKeyInput = (value: string) => {
    const parsed = value.trim().startsWith('{') ? parseBobKeyFile(value) : null;
    if (parsed) {
      setKey(parsed.apikey);
      if (parsed.expiresAt) setExpires(parsed.expiresAt);
      setMessage('Key file recognised. Click Save to store the key.');
    } else {
      setKey(value);
    }
  };

  const install = async () => {
    setBusy('install'); setMessage(null);
    try { setStatus(await installBobMcp()); setCheck(null); setMessage('Bublex MCP installed in Bob\'s workspace.'); } catch (e) { setMessage(detail(e, 'Install failed')); } finally { setBusy(''); }
  };
  const runCheck = async () => {
    setBusy('check'); setMessage(null);
    try { setCheck(await checkBob()); await load(); } catch (e) { setMessage(detail(e, 'The check failed')); } finally { setBusy(''); }
  };

  const items = check?.items ?? [
    { id: 'installed', label: 'Bob Shell installed', ok: status ? status.installed : null, detail: status ? (status.installed ? `${status.path} · ${status.version ?? ''}` : 'The `bob` command was not found. Install Bob Shell first.') : 'Checking…' },
    { id: 'key_stored', label: 'API key stored', ok: status ? status.has_key && !status.key_expired : null, detail: status ? (status.has_key ? `A key is stored, ${expiryLabel(status.expires_at, status.days_left) || 'no expiry known'}.` : 'No key yet. Import the key file below.') : '' },
    { id: 'mcp_installed', label: 'Bublex MCP installed in Bob', ok: status ? status.workspace.installed : null, detail: status ? (status.workspace.installed ? `${status.workspace.allowed} read tools allowed, ${status.workspace.disabled} others disabled for Bob.` : 'Not installed yet. Click Install / refresh.') : '' },
    { id: 'other_mcps', label: 'Your other Bob MCP servers', ok: status ? true : null, detail: status ? (status.mcp_servers.filter((s) => s.name !== 'bublex' && s.name !== 'synaptik').map((s) => `${s.name} (${s.enabled ? 'on' : 'off'})`).join(', ') || 'None configured.') : '' },
  ];

  return (
    <div role="presentation"
      className={`space-y-3 rounded-xl border bg-surface p-3.5 text-xs shadow-sm transition-colors ${dragging ? 'border-apple-blue-400 bg-apple-blue-50' : 'border-apple-gray-200'}`}
      onDragOver={(e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => { e.preventDefault(); setDragging(false); void importFile(e.dataTransfer?.files?.[0]); }}
    >
      <div className="flex items-baseline justify-between gap-2">
        <h5 className="text-[13px] font-semibold text-apple-gray-900">Bob Shell</h5>
        {status?.version && <span className="text-[11px] text-apple-gray-400">{status.version}</span>}
      </div>
      <p className="leading-relaxed text-apple-gray-500">
        Bob is a command line agent. The chat runs it headless, with its own MCP servers. Bublex installs its MCP into its own Bob workspace (your global Bob config stays as it is),
        lets Bob <strong>read</strong>, and shows every change on the review card first.
      </p>

      <ul className="space-y-2">
        {items.map((i) => (
          <li key={i.id} className="flex items-start gap-2">
            <Mark ok={i.ok} />
            <span className="min-w-0"><span className="font-medium text-apple-gray-900">{i.label}</span><span className="block break-words text-apple-gray-500">{i.detail}</span></span>
          </li>
        ))}
        {!check && (
          <>
            <li className="flex items-start gap-2"><Mark ok={null} /><span><span className="font-medium text-apple-gray-900">API key accepted by Bob</span><span className="block text-apple-gray-500">Click Check to test it (costs a little).</span></span></li>
            <li className="flex items-start gap-2"><Mark ok={null} /><span><span className="font-medium text-apple-gray-900">Bublex MCP answers Bob</span><span className="block text-apple-gray-500">Part of the check.</span></span></li>
          </>
        )}
      </ul>

      <div className="flex flex-wrap items-center gap-2">
        <button onClick={() => void install()} disabled={busy !== '' || !status?.installed} className="rounded-lg border border-apple-gray-200 px-3 py-1.5 font-medium text-apple-gray-800 hover:bg-apple-gray-50 disabled:opacity-40">{busy === 'install' ? 'Installing…' : 'Install / refresh MCP'}</button>
        <button onClick={() => void runCheck()} disabled={busy !== '' || !status?.installed} className="inline-flex items-center gap-1.5 rounded-lg bg-apple-blue-600 px-3 py-1.5 font-medium text-white hover:bg-apple-blue-700 disabled:opacity-40">{busy === 'check' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{busy === 'check' ? 'Checking…' : 'Check connection'}</button>
        {check && <span className={check.ok ? 'font-medium text-emerald-700' : 'font-medium text-red-600'}>{check.ok ? 'Bob is ready' : 'Not ready'}</span>}
      </div>

      <div className="border-t border-apple-gray-100 pt-3">
        <div className="mb-1.5 font-medium text-apple-gray-900">API key</div>
        <div className="flex flex-wrap items-center gap-2">
          <label className={`relative inline-flex cursor-pointer items-center rounded-lg border border-apple-gray-200 px-3 py-1.5 font-medium text-apple-gray-800 hover:bg-apple-gray-50 focus-within:ring-2 focus-within:ring-apple-blue-300 ${busy !== '' ? 'pointer-events-none opacity-40' : ''}`}>
            Import key file…
            <input type="file" accept="application/json,.json" aria-label="Bob key file" className="sr-only" disabled={busy !== ''} onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <span className="text-apple-gray-500">or drop the file on this card, or paste the key (or the whole file text):</span>
        </div>
        <div className="mt-1.5 flex gap-2">
          <input type="password" autoComplete="off" value={key} onChange={(e) => onKeyInput(e.target.value)} placeholder={provider?.has_key ? 'a key is stored; paste to replace it' : 'Bob API key'} className="min-w-0 flex-1 rounded-lg border border-apple-gray-200 bg-surface px-2.5 py-1.5 focus:border-apple-blue-400 focus:outline-none" />
          <input value={expires} onChange={(e) => setExpires(e.target.value)} placeholder="expires (optional)" title="e.g. 2027-02-05T23:00:00Z" className="w-36 rounded-lg border border-apple-gray-200 bg-surface px-2.5 py-1.5 focus:border-apple-blue-400 focus:outline-none" />
          <button onClick={() => void save(key, expires || undefined)} disabled={busy !== '' || !key.trim()} className="rounded-lg bg-apple-blue-600 px-3 py-1.5 font-medium text-white hover:bg-apple-blue-700 disabled:opacity-40">Save</button>
        </div>
        <p className="mt-1.5 text-[11px] text-apple-gray-500">Stored on this computer only (owner-only file, not in the database or backups), never shown again. Bob receives it as an environment variable when it runs.</p>
      </div>
      {message && <p className="text-apple-gray-700" role="status">{message}</p>}
    </div>
  );
}
