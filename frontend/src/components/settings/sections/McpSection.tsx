import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, Copy, Eye, EyeOff, KeyRound, Plug, RefreshCw } from 'lucide-react';
import { getMcpSettings, getMcpStatus, regenerateMcpToken, type McpSettings, type McpStatus, type McpToolKind } from '../../../services/api/mcp.api';
import { SectionHeader } from './SectionHeader';
import { useLayoutContext } from '../../../contexts/LayoutContext';
import { buildSnippets, maskToken } from './mcpSnippets';
import { confirmDialog } from '../../common/confirmDialog';

const FALLBACK_URL = 'http://localhost:8000/mcp';

const KIND_META: Record<McpToolKind, { label: string; hint: string; tone: string }> = {
  read: { label: 'Read', hint: 'Look things up, no changes', tone: 'bg-info-light text-info-dark' },
  write: { label: 'Create / update', hint: 'Adds or edits data', tone: 'bg-warning-light text-warning-dark' },
  delete: { label: 'Delete', hint: 'Removes data immediately', tone: 'bg-error-light text-error-dark' },
};

/** `code` is what is shown; `copyText` (default: the same) is what the Copy button puts on the clipboard. */
function CodeBlock({ code, label, copyText }: { code: string; label: string; copyText?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(copyText ?? code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable (insecure context): the text is still selectable */
    }
  };
  return (
    <div className="relative group">
      <pre className="bg-apple-gray-900 text-apple-gray-50 text-xs rounded-lg p-3 pr-20 overflow-x-auto whitespace-pre">{code}</pre>
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy ${label}`}
        className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium bg-white/10 text-white hover:bg-white/20 transition-colors"
      >
        {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function Step({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <span className="flex-shrink-0 w-5 h-5 mt-0.5 rounded-full bg-apple-gray-200 text-apple-gray-700 text-[11px] font-semibold flex items-center justify-center">{n}</span>
      <div className="flex-1 min-w-0 space-y-2 text-sm text-apple-gray-700">{children}</div>
    </li>
  );
}

type Client = 'claude-code' | 'claude-desktop' | 'bob';
const EXAMPLE_QUESTIONS = [
  'What are the latest notes and activities for Lena and Alexander?',
  'For which accounts is Lena assigned?',
  'Who is on the BLUEFIELD ENERGY team and which activities are open there?',
  'What is overdue, and who owns it?',
  'What do we have on the customer contact Jamie Chen?',
  'Which notes changed since Monday?',
];

export function McpSection() {
  const bubble = useLayoutContext().layout === 'bubble';
  const [client, setClient] = useState<Client>('claude-code');
  const [toolFilter, setToolFilter] = useState<'all' | McpToolKind>('all');
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [error, setError] = useState(false);
  const [settings, setSettings] = useState<McpSettings | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);

  useEffect(() => {
    getMcpStatus().then(setStatus).catch(() => setError(true));
    getMcpSettings().then(setSettings).catch(() => setTokenError('Could not load the MCP token.'));
  }, []);

  const url = status?.endpoint ?? FALLBACK_URL;
  const allTools = useMemo(() => (status?.tools ?? []).map((t) => t.name), [status]);

  const token = settings?.token ?? null;
  const required = settings?.token_required ?? true;
  // What is shown hides the token until "Reveal"; what the Copy buttons copy always has the real one.
  const real = useMemo(() => buildSnippets({ url, token, required, tools: allTools }), [url, token, required, allTools]);
  const shown = useMemo(
    () => (token && !revealed ? buildSnippets({ url, token: maskToken(token), required, tools: allTools }) : real),
    [url, token, revealed, required, allTools, real]
  );

  const copyToken = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setTokenCopied(true);
      setTimeout(() => setTokenCopied(false), 1500);
    } catch {
      /* clipboard unavailable: Reveal shows the token so it can be selected */
    }
  };

  const regenerate = async () => {
    const ok = await confirmDialog({
      title: 'Regenerate the MCP token?',
      message: 'The current token stops working immediately. Every MCP client (Claude Code, Claude Desktop, Bob, scripts) must be updated with the new token before it can connect again.',
      confirmLabel: 'Regenerate',
    });
    if (!ok) return;
    setRegenerating(true);
    setTokenError(null);
    try {
      setSettings(await regenerateMcpToken());
      setRevealed(false);
    } catch {
      setTokenError('Could not regenerate the token. Is the backend running?');
    } finally {
      setRegenerating(false);
    }
  };

  const claudeCode = shown.claudeCode;
  const claudeDesktop = shown.claudeDesktop;
  const bob = shown.bob;


  if (bubble) {
    const tools = (status?.tools ?? []).filter((t) => toolFilter === 'all' || t.kind === toolFilter);
    const countOf = (k: McpToolKind) => (status?.tools ?? []).filter((t) => t.kind === k).length;
    return (
      <div className="bz-mcp space-y-5">
        <SectionHeader
          title="MCP service"
          description="Let AI assistants such as Bob and Claude read and update your Bublex accounts, notes and activities."
          badge={
            error ? <span className="bz-status bz-status-off">● Backend unreachable</span> : <span className="bz-status">● {status ? 'Running' : 'Checking…'}</span>
          }
        />

        <div className="bz-ai-board">
          <div className="bz-card">
            <div className="bz-card-h"><h3>Server</h3></div>
            {error ? (
              <div className="bz-note bz-note-bad">
                <div>
                  <b>Could not reach the backend</b>
                  <small>The MCP endpoint is part of the backend, so it is down while the backend is down. Start the backend and reload this page.</small>
                </div>
              </div>
            ) : (
              <>
                <p className="bz-sub">
                  The MCP server runs inside the Bublex backend: always on, no separate service to start. Whenever the backend is up, MCP is up.
                </p>
                <div className="bz-lbl">Server URL</div>
                <CodeBlock code={url} label="server URL" />
                <div className="bz-tiles bz-tiles-2">
                  <div className="bz-tile bz-tile-sky"><b>{status ? status.tools.length : '–'}</b><small>Tools</small></div>
                  <div className="bz-tile bz-tile-mint"><b>{status ? countOf('read') : '–'}</b><small>Read only</small></div>
                  <div className="bz-tile bz-tile-butter"><b>{status ? countOf('write') : '–'}</b><small>Create / update</small></div>
                  <div className="bz-tile bz-tile-peach"><b>{status ? countOf('delete') : '–'}</b><small>Delete</small></div>
                </div>
              </>
            )}
          </div>

          <div className="bz-card">
            <div className="bz-card-h"><h3>Access token</h3></div>
            <p className="bz-sub">
              {required
                ? 'MCP clients must send this token with every request. It is created automatically, stays the same across restarts and upgrades, and only changes when you regenerate it. The snippets contain it (hidden until you press Reveal, the Copy buttons always copy the real one).'
                : 'The token is not required at the moment (switched off in Settings → Admin → Features), but the snippets still work with it.'}
            </p>
            {settings ? (
              <div className="space-y-3">
                <code data-testid="mcp-token" className="bz-token">
                  {revealed ? settings.token : maskToken(settings.token)}
                </code>
                <div className="bz-actions">
                  <button type="button" className="bz-pill" onClick={() => setRevealed((v) => !v)} aria-label={revealed ? 'Hide token' : 'Reveal token'}>
                    {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    {revealed ? 'Hide' : 'Reveal'}
                  </button>
                  <button type="button" className="bz-pill" onClick={copyToken} aria-label="Copy token">
                    {tokenCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {tokenCopied ? 'Copied' : 'Copy'}
                  </button>
                  <button type="button" className="bz-pill bz-pill-danger" onClick={regenerate} disabled={regenerating}>
                    <RefreshCw className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                    Regenerate token
                  </button>
                </div>
                {tokenError && <div className="text-xs text-error-dark">{tokenError}</div>}
                {settings.regenerated_at && <p className="bz-sub">Last regenerated {new Date(settings.regenerated_at).toLocaleString()}.</p>}
              </div>
            ) : (
              <div className="bz-sub">{tokenError ?? 'Loading token…'}</div>
            )}
          </div>
        </div>

        <div className="bz-card">
          <div className="bz-card-h">
            <h3>Connect a client</h3>
            <div className="bz-seg" role="tablist" aria-label="MCP client">
              {([['claude-code', 'Claude Code'], ['claude-desktop', 'Claude Desktop'], ['bob', 'Bob']] as [Client, string][]).map(([id, label]) => (
                <button key={id} type="button" role="tab" aria-selected={client === id} className={client === id ? 'on' : ''} onClick={() => setClient(id)}>{label}</button>
              ))}
            </div>
          </div>
          {client === 'claude-code' && (
            <ol className="space-y-3">
              <Step n={1}>
                <p>Run this once in any terminal. <code className="text-xs bg-apple-gray-100 px-1 rounded">--scope user</code> makes it available in every project.</p>
                <CodeBlock code={claudeCode} copyText={real.claudeCode} label="Claude Code command" />
                <p className="text-xs text-apple-gray-500">Already added Bublex before? Run <code>claude mcp remove bublex</code> first, or after regenerating the token, then add it again.</p>
              </Step>
              <Step n={2}>
                <p>Check it: <code className="text-xs bg-apple-gray-100 px-1 rounded">claude mcp list</code> should show <strong>bublex</strong> as connected. Inside Claude Code, <code className="text-xs bg-apple-gray-100 px-1 rounded">/mcp</code> lists the tools.</p>
              </Step>
            </ol>
          )}
          {client === 'claude-desktop' && (
            <ol className="space-y-3">
              <Step n={1}>
                <p>
                  Open <strong>Settings → Developer → Edit Config</strong>. This opens <code className="text-xs bg-apple-gray-100 px-1 rounded">claude_desktop_config.json</code>
                  {' '}(macOS: <code className="text-xs bg-apple-gray-100 px-1 rounded">~/Library/Application Support/Claude/</code>).
                </p>
              </Step>
              <Step n={2}>
                <p>Add the server. Claude Desktop only starts local commands, so the small <code className="text-xs bg-apple-gray-100 px-1 rounded">mcp-remote</code> bridge connects it to the URL above (needs Node.js).</p>
                <CodeBlock code={claudeDesktop} copyText={real.claudeDesktop} label="Claude Desktop config" />
                <p className="text-xs text-apple-gray-500">If the file already has an <code>mcpServers</code> block, add only the <code>bublex</code> entry to it. The token travels in the <code>env</code> entry.</p>
              </Step>
              <Step n={3}>
                <p>Quit and reopen Claude Desktop. Bublex appears in the tools menu of a new chat.</p>
              </Step>
            </ol>
          )}
          {client === 'bob' && (
            <ol className="space-y-3">
              <Step n={1}>
                <p>In Bob, open the settings menu in the Bob panel, choose the <strong>MCP</strong> tab and click <strong>Edit Global MCP</strong>. That opens Bob's global MCP file (<code className="text-xs bg-apple-gray-100 px-1 rounded">~/.bob/settings/mcp.json</code> in current Bob docs).</p>
              </Step>
              <Step n={2}>
                <p>Add the server:</p>
                <CodeBlock code={bob} copyText={real.bob} label="Bob MCP config" />
                <p className="text-xs text-apple-gray-500">
                  <code>alwaysAllow</code> lists all {allTools.length || 'available'} tools, so Bob runs them without asking, including create, update and delete.
                  Remove the delete tools from the list if you want Bob to confirm those first.
                  For a single project instead, put the same block in <code>.bob/mcp.json</code> in that project.
                </p>
              </Step>
              <Step n={3}>
                <p>Save. Bob reconnects automatically and shows <strong>bublex</strong> in the MCP tab.</p>
              </Step>
            </ol>
          )}
        </div>

        <div className="bz-card">
          <div className="bz-card-h"><h3>Try asking</h3></div>
          <div className="bz-chips-wrap">
            {EXAMPLE_QUESTIONS.map((question) => (<span key={question} className="bz-chip-q">“{question}”</span>))}
          </div>
          <p className="bz-sub">The assistant picks the right tool. People, accounts and customers are found by partial name, ignoring case and accents.</p>
        </div>

        <div className="bz-card">
          <div className="bz-card-h">
            <h3>Available tools{status ? ` (${status.tools.length})` : ''}</h3>
            <div className="bz-seg" role="group" aria-label="Filter tools">
              {([['all', 'All'], ['read', 'Read'], ['write', 'Create / update'], ['delete', 'Delete']] as ['all' | McpToolKind, string][]).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={toolFilter === id} className={toolFilter === id ? 'on' : ''} onClick={() => setToolFilter(id)}>{label}</button>
              ))}
            </div>
          </div>
          {hiddenNote(status)}
          <div className="bz-note bz-note-warn">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <div>
              <small>
                Connected assistants can change and delete data, including accounts and notes. Keep the token private and do not expose the backend to other networks.
                Web pages in your browser cannot use the endpoint: requests from other sites are blocked.
              </small>
            </div>
          </div>
          <div className="bz-list">
            {tools.map((tool) => {
              const meta = KIND_META[tool.kind];
              return (
                <div key={tool.name} className="bz-list-r bz-tool-r">
                  <div className="bz-tx"><b className="font-mono">{tool.name}</b><small>{tool.description}</small></div>
                  <span className={`bz-kind bz-kind-${tool.kind}`} title={meta.hint}>{meta.label}</span>
                </div>
              );
            })}
            {status && tools.length === 0 && <div className="bz-empty">No tools of this kind.</div>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <SectionHeader
        title="MCP"
        description="Let AI assistants such as Bob and Claude read and update your Bublex accounts, notes and activities."
      />

      {/* Status */}
      <section className="rounded-xl border border-apple-gray-200 bg-surface p-4">
        {error ? (
          <div className="flex items-start gap-3 text-sm text-error-dark">
            <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">Could not reach the backend</div>
              <div className="text-apple-gray-600">The MCP endpoint is part of the backend, so it is down while the backend is down. Start the backend and reload this page.</div>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 flex-shrink-0 mt-0.5 text-success" />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-apple-gray-900">
                {status ? 'Running' : 'Checking…'}
                <span className="ml-2 font-normal text-apple-gray-500">always on, no separate service to start</span>
              </div>
              <p className="text-xs text-apple-gray-500 mt-0.5">
                The MCP server runs inside the Bublex backend. Whenever the backend is up, MCP is up.
              </p>
              <div className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-apple-gray-400">Server URL</div>
              <CodeBlock code={url} label="server URL" />
            </div>
          </div>
        )}
      </section>

      {/* Token */}
      <section className="rounded-xl border border-apple-gray-200 bg-surface p-4 space-y-3">
        <h3 className="text-base font-semibold text-apple-gray-900 flex items-center gap-2">
          <KeyRound className="w-4 h-4" /> Access token
        </h3>
        <p className="text-sm text-apple-gray-600">
          {required
            ? 'MCP clients must send this token with every request. It is created automatically, stays the same across restarts and upgrades, and only changes when you regenerate it. The snippets below contain it (hidden until you press Reveal, the Copy buttons always copy the real one).'
            : 'The token is not required at the moment (switched off in Settings → Admin → Features), but the snippets below still work with it.'}
        </p>
        {settings ? (
          <div className="flex flex-wrap items-center gap-2">
            <code
              data-testid="mcp-token"
              className="flex-1 min-w-[16rem] px-3 py-2 rounded-lg bg-apple-gray-900 text-apple-gray-50 text-xs font-mono break-all"
            >
              {revealed ? settings.token : maskToken(settings.token)}
            </code>
            <button
              type="button"
              onClick={() => setRevealed((v) => !v)}
              aria-label={revealed ? 'Hide token' : 'Reveal token'}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-apple-gray-200 text-xs font-medium text-apple-gray-700 hover:bg-apple-gray-50"
            >
              {revealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {revealed ? 'Hide' : 'Reveal'}
            </button>
            <button
              type="button"
              onClick={copyToken}
              aria-label="Copy token"
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-apple-gray-200 text-xs font-medium text-apple-gray-700 hover:bg-apple-gray-50"
            >
              {tokenCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {tokenCopied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={regenerate}
              disabled={regenerating}
              className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-error text-xs font-medium text-error-dark hover:bg-error-light disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
              Regenerate token
            </button>
          </div>
        ) : (
          <div className="text-xs text-apple-gray-500">{tokenError ?? 'Loading token…'}</div>
        )}
        {settings && tokenError && <div className="text-xs text-error-dark">{tokenError}</div>}
        {settings?.regenerated_at && (
          <p className="text-xs text-apple-gray-500">Last regenerated {new Date(settings.regenerated_at).toLocaleString()}.</p>
        )}
      </section>

      {/* Claude Code */}
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-apple-gray-900 flex items-center gap-2">
          <Plug className="w-4 h-4" /> Claude Code <span className="text-xs font-normal text-apple-gray-500">(global, all projects)</span>
        </h3>
        <ol className="space-y-3">
          <Step n={1}>
            <p>Run this once in any terminal. <code className="text-xs bg-apple-gray-100 px-1 rounded">--scope user</code> makes it available in every project.</p>
            <CodeBlock code={claudeCode} copyText={real.claudeCode} label="Claude Code command" />
            <p className="text-xs text-apple-gray-500">Already added Bublex before? Run <code>claude mcp remove bublex</code> first, or after regenerating the token, then add it again.</p>
          </Step>
          <Step n={2}>
            <p>Check it: <code className="text-xs bg-apple-gray-100 px-1 rounded">claude mcp list</code> should show <strong>bublex</strong> as connected. Inside Claude Code, <code className="text-xs bg-apple-gray-100 px-1 rounded">/mcp</code> lists the tools.</p>
          </Step>
        </ol>
      </section>

      {/* Claude Desktop */}
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-apple-gray-900 flex items-center gap-2">
          <Plug className="w-4 h-4" /> Claude Desktop
        </h3>
        <ol className="space-y-3">
          <Step n={1}>
            <p>
              Open <strong>Settings → Developer → Edit Config</strong>. This opens <code className="text-xs bg-apple-gray-100 px-1 rounded">claude_desktop_config.json</code>
              {' '}(macOS: <code className="text-xs bg-apple-gray-100 px-1 rounded">~/Library/Application Support/Claude/</code>).
            </p>
          </Step>
          <Step n={2}>
            <p>Add the server. Claude Desktop only starts local commands, so the small <code className="text-xs bg-apple-gray-100 px-1 rounded">mcp-remote</code> bridge connects it to the URL above (needs Node.js).</p>
            <CodeBlock code={claudeDesktop} copyText={real.claudeDesktop} label="Claude Desktop config" />
            <p className="text-xs text-apple-gray-500">If the file already has an <code>mcpServers</code> block, add only the <code>bublex</code> entry to it. The token travels in the <code>env</code> entry.</p>
          </Step>
          <Step n={3}>
            <p>Quit and reopen Claude Desktop. Bublex appears in the tools menu of a new chat.</p>
          </Step>
        </ol>
      </section>

      {/* Bob */}
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-apple-gray-900 flex items-center gap-2">
          <Plug className="w-4 h-4" /> Bob <span className="text-xs font-normal text-apple-gray-500">(global, all workspaces)</span>
        </h3>
        <ol className="space-y-3">
          <Step n={1}>
            <p>In Bob, open the settings menu in the Bob panel, choose the <strong>MCP</strong> tab and click <strong>Edit Global MCP</strong>. That opens Bob's global MCP file (<code className="text-xs bg-apple-gray-100 px-1 rounded">~/.bob/settings/mcp.json</code> in current Bob docs).</p>
          </Step>
          <Step n={2}>
            <p>Add the server:</p>
            <CodeBlock code={bob} copyText={real.bob} label="Bob MCP config" />
            <p className="text-xs text-apple-gray-500">
              <code>alwaysAllow</code> lists all {allTools.length || 'available'} tools, so Bob runs them without asking, including create, update and delete.
              Remove the delete tools from the list if you want Bob to confirm those first.
              For a single project instead, put the same block in <code>.bob/mcp.json</code> in that project.
            </p>
          </Step>
          <Step n={3}>
            <p>Save. Bob reconnects automatically and shows <strong>bublex</strong> in the MCP tab.</p>
          </Step>
        </ol>
      </section>

      {/* Example questions */}
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-apple-gray-900">Try asking</h3>
        <ul className="grid gap-2 sm:grid-cols-2">
          {[
            'What are the latest notes and activities for Lena and Alexander?',
            'For which accounts is Lena assigned?',
            'Who is on the BLUEFIELD ENERGY team and which activities are open there?',
            'What is overdue, and who owns it?',
            'What do we have on the customer contact Jamie Chen?',
            'Which notes changed since Monday?',
          ].map((question) => (
            <li key={question} className="px-3 py-2 rounded-lg border border-apple-gray-200 bg-surface text-sm text-apple-gray-700">
              “{question}”
            </li>
          ))}
        </ul>
        <p className="text-xs text-apple-gray-500">
          The assistant picks the right tool. People, accounts and customers are found by partial name, ignoring case and accents.
        </p>
      </section>

      {/* Tools */}
      <section className="space-y-3">
        <h3 className="text-base font-semibold text-apple-gray-900">Available tools{status ? ` (${status.tools.length})` : ''}</h3>
        {hiddenNote(status)}
        <div className="rounded-lg border border-warning bg-warning-light/40 p-3 text-xs text-apple-gray-700 flex gap-2">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 text-warning-dark mt-0.5" />
          <span>
            Connected assistants can change and delete data, including accounts and notes. Keep the token private and do not expose the backend to other networks.
            Web pages in your browser cannot use the endpoint: requests from other sites are blocked.
          </span>
        </div>
        {(['read', 'write', 'delete'] as McpToolKind[]).map((kind) => {
          const tools = (status?.tools ?? []).filter((t) => t.kind === kind);
          if (tools.length === 0) return null;
          const meta = KIND_META[kind];
          return (
            <div key={kind} className="rounded-xl border border-apple-gray-200 bg-surface">
              <div className="flex items-center gap-2 px-4 py-2 border-b border-apple-gray-100">
                <span className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${meta.tone}`}>{meta.label}</span>
                <span className="text-xs text-apple-gray-500">{meta.hint}</span>
              </div>
              <ul className="divide-y divide-apple-gray-100">
                {tools.map((tool) => (
                  <li key={tool.name} className="px-4 py-2">
                    <code className="text-xs font-semibold text-apple-gray-900">{tool.name}</code>
                    <div className="text-xs text-apple-gray-500">{tool.description}</div>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </section>
    </div>
  );
}

/** "12 tools are hidden because their feature is off": switched-off features offer no MCP tools. */
function hiddenNote(status: McpStatus | null) {
  const hidden = status?.hidden_tools ?? [];
  if (hidden.length === 0) return null;
  const features = [...new Set(hidden.map((t) => t.feature).filter(Boolean))].sort();
  return (
    <p className="text-xs text-apple-gray-500" data-testid="mcp-hidden-tools">
      {hidden.length} {hidden.length === 1 ? 'tool is' : 'tools are'} hidden because {features.length === 1 ? 'its feature is' : 'their features are'} switched off
      in Settings → Admin → Features: {features.join(', ')}.
    </p>
  );
}
