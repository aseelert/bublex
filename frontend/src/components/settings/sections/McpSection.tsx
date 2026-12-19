/**
 * Settings → MCP service: two tabs, kept in `?tab=` (SettingsTabs; card → tab map in settingsSearch.ts).
 *   Connect  server URL and tool counts, the access token, the snippets per client, example questions
 *   Tools    the presets (Everything, Daily work, Read only, Custom) and every tool, folded by topic, with search,
 *            ranking, the call counts and the checkboxes that decide which tools are offered at all (McpToolsCard;
 *            saved at once with PUT /api/mcp-settings/tools). This is the one place that decides for every assistant.
 * The Connect tab copies the setup without a toolset by default ("Your choice"); a shorter list per connection stays
 * possible for advanced use and only narrows the choice of the Tools tab.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, Plug, RefreshCw, Wrench } from 'lucide-react';
import {
  getMcpSettings, getMcpStatus, getMcpToolSelection, regenerateMcpToken, resetMcpUsage, setMcpToolSelection,
  type McpSettings, type McpStatus, type McpTool, type McpToolKind, type McpToolPreset,
} from '../../../services/api/mcp.api';
import { showUndoToast } from '../../common/UndoToast';
import { SectionHeader } from './SectionHeader';
import { McpToolsCard } from './McpToolsCard';
import { buildSnippets, maskToken, type SnippetToolset } from './mcpSnippets';
import { confirmDialog } from '../../common/confirmDialog';
import { SettingsTabs, SettingsTabPanel, useSettingsTab, type SettingsTabItem } from '../SettingsTabs';
import { SECTION_TABS } from '../settingsSearch';
import { activePreset, applySelection, offList, presetOff, shortCount } from '../../../utils/settings/mcpTools';

const FALLBACK_URL = 'http://localhost:8000/mcp';
/** The tabs of MCP; the ids are the `?tab=` values and the card → tab map in settingsSearch.ts. */
const MCP_TABS = SECTION_TABS.mcp ?? ['connect', 'tools'];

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

/** The tool lists a connection can ask for. `all` (no `?toolset=`) is the choice of the Tools tab, the default. */
const TOOL_LISTS: { id: SnippetToolset; label: string; hint: string }[] = [
  { id: 'all', label: 'Your choice', hint: 'this client gets every tool you chose on the Tools tab, and follows when you change it there' },
  { id: 'core', label: 'Daily work', hint: 'this client gets only the Daily work tools (find, read and search, plus creating and editing notes, activities, accounts, contacts and opportunities) of your choice' },
  { id: 'read', label: 'Read only', hint: 'this client gets only the read-only tools (find, read and search; nothing is changed) of your choice' },
];
const PRESET_NAMES: Record<string, string> = { all: 'Everything', core: 'Daily work', read: 'Read only', custom: 'Custom' };

const num = (n: number) => n.toLocaleString('en-US');
const inList = (tool: McpTool, list: SnippetToolset) => list === 'all' || (tool.toolsets ?? []).includes(list);
const tokensOf = (tools: McpTool[]) => tools.reduce((sum, t) => sum + (t.tokens ?? 0), 0);
const EXAMPLE_QUESTIONS = [
  'What are the latest notes and activities for Lena and Alexander?',
  'For which accounts is Lena assigned?',
  'Who is on the BLUEFIELD ENERGY team and which activities are open there?',
  'What is overdue, and who owns it?',
  'What do we have on the customer contact Jamie Chen?',
  'Which notes changed since Monday?',
];

export function McpSection() {
  const [tab, setTab] = useSettingsTab({ scope: 'mcp', tabs: MCP_TABS, defaultTab: 'connect' });
  const [client, setClient] = useState<Client>('claude-code');
  const [toolList, setToolList] = useState<SnippetToolset>('all');
  const [status, setStatus] = useState<McpStatus | null>(null);
  const [error, setError] = useState(false);
  const [settings, setSettings] = useState<McpSettings | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [regenerating, setRegenerating] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [presets, setPresets] = useState<McpToolPreset[]>([]);
  // the newest status, so quick clicks in a row each build on the one before (the page updates before the server answers)
  const statusRef = useRef<McpStatus | null>(null);
  statusRef.current = status;
  // saves run one after the other, so the last click is what the server keeps
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    getMcpStatus().then(setStatus).catch(() => setError(true));
    getMcpSettings().then(setSettings).catch(() => setTokenError('Could not load the MCP token.'));
    getMcpToolSelection().then((sel) => setPresets(sel.presets ?? [])).catch(() => undefined); // no presets: the bar stays hidden
  }, []);
  const choice = useMemo(() => activePreset(status, presets), [status, presets]);

  const url = status?.endpoint ?? FALLBACK_URL;
  // Bob's alwaysAllow and the counts follow the tool list chosen for the connection
  const listTools = useMemo(() => (status?.tools ?? []).filter((t) => inList(t, toolList)), [status, toolList]);
  const allTools = useMemo(() => listTools.map((t) => t.name), [listTools]);

  const token = settings?.token ?? null;
  const required = settings?.token_required ?? true;
  // What is shown hides the token until "Reveal"; what the Copy buttons copy always has the real one.
  const real = useMemo(() => buildSnippets({ url, token, required, tools: allTools, toolset: toolList }), [url, token, required, allTools, toolList]);
  const shown = useMemo(
    () => (token && !revealed ? buildSnippets({ url, token: maskToken(token), required, tools: allTools, toolset: toolList }) : real),
    [url, token, revealed, required, allTools, toolList, real]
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

  const resetUsage = async () => {
    const ok = await confirmDialog({
      title: 'Reset the call counts?',
      message: 'The number of calls and the last use of every tool are forgotten, and counting starts again from now. Nothing else changes.',
      confirmLabel: 'Reset counts',
    });
    if (!ok) return;
    try {
      await resetMcpUsage();
      setStatus(await getMcpStatus());
    } catch {
      setError(true);
    }
  };

  /** Save the tools turned off by hand; every count on the page follows at once, a failed save shows what the server keeps. */
  const saveSelection = async (off: string[]): Promise<boolean> => {
    const before = statusRef.current;
    if (!before) return false;
    const next = applySelection(before, off);
    statusRef.current = next;
    setStatus(next);
    setSelectionError(null);
    const saved = saveQueue.current.catch(() => undefined).then(() => setMcpToolSelection(off));
    saveQueue.current = saved;
    try {
      await saved;
    } catch {
      setSelectionError('Could not save the choice. Is the backend running?');
      // show what the server really keeps; without an answer, the state before this click
      const truth = await getMcpStatus().catch(() => before);
      statusRef.current = truth;
      setStatus(truth);
      return false;
    }
    getMcpStatus().then((fresh) => { if (statusRef.current === next) setStatus(fresh); }).catch(() => undefined);
    return true;
  };

  /** Set the choice to exactly one preset; Undo puts the choice before it back (a custom one too). */
  const applyPreset = async (preset: McpToolPreset) => {
    const before = statusRef.current;
    if (!before) return;
    const previous = offList(before);
    const was = PRESET_NAMES[activePreset(before, presets)];
    if (!(await saveSelection(presetOff(before, preset)))) return;
    const offered = statusRef.current?.tools.length ?? 0;
    showUndoToast({
      message: `Tools set to ${preset.label}: ${offered} offered (was ${was}).`,
      onUndo: () => { void saveSelection(previous); },
    });
  };

  const claudeCode = shown.claudeCode;
  const claudeDesktop = shown.claudeDesktop;
  const bob = shown.bob;

  const hiddenTools = status?.hidden_tools ?? [];
  const countOf = (k: McpToolKind) => (status?.tools ?? []).filter((t) => t.kind === k).length;
  const tabs: SettingsTabItem[] = [
    { id: 'connect', label: <><Plug className="w-3.5 h-3.5" aria-hidden="true" /> Connect</>, title: 'Server, access token and how to connect a client' },
    {
      id: 'tools',
      label: <><Wrench className="w-3.5 h-3.5" aria-hidden="true" /> Tools</>,
      count: status ? status.tools.length : undefined,
      title: status?.tokens_offered != null ? `${status.tools.length} tools, about ${shortCount(status.tokens_offered)} tokens` : 'Every tool an assistant is offered',
    },
  ];
  return (
    <div className="bz-mcp space-y-5">
      <SectionHeader
        title="MCP service"
        description="Let AI assistants such as Bob and Claude read and update your Bublex accounts, notes and activities."
        badge={
          error ? <span className="bz-status bz-status-off">● Backend unreachable</span> : <span className="bz-status">● {status ? 'Running' : 'Checking…'}</span>
        }
      />

      <SettingsTabs label="MCP" idPrefix="mcp" tabs={tabs} active={tab} onChange={setTab} />

      <SettingsTabPanel idPrefix="mcp" active={tab} className="space-y-5">
        {tab === 'connect' && (
          <>
            <div className="bz-ai-board">
              <div className="bz-card">
                <div className="bz-card-h"><h3 id="sc-mcp-server">Server</h3></div>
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
                    {status && status.tokens_offered != null && (
                      <p className="bz-sub bz-mcp-cost" data-testid="mcp-token-cost">
                        The tool list costs a model about <b>{num(status.tokens_offered)} tokens</b> each time an assistant loads all of it.
                        {hiddenTools.length > 0 && <> Switched-off features keep {hiddenTools.length} more {hiddenTools.length === 1 ? 'tool' : 'tools'} (about {num(status.tokens_hidden ?? 0)} tokens) out of it.</>}
                        {(status.deselected_tools?.length ?? 0) > 0 && <> You turned off {status.deselected_tools?.length} more by hand (about {num(status.tokens_deselected ?? 0)} tokens).</>}
                        {' '}Which tools are offered is decided in Settings → Admin → Features (every switch there shows its tools and tokens) and on the Tools tab
                        {presets.length > 0 && status ? <> (now: <b>{PRESET_NAMES[choice]}</b>)</> : null}.
                      {' '}<button type="button" className="bz-link" onClick={() => setTab('tools')}>See all tools</button>
                      </p>
                    )}
                  </>
                )}
              </div>

              <div className="bz-card">
                <div className="bz-card-h"><h3 id="sc-mcp-token">Access token</h3></div>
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
                <h3 id="sc-mcp-connect">Connect a client</h3>
                <div className="bz-seg" role="tablist" aria-label="MCP client">
                  {([['claude-code', 'Claude Code'], ['claude-desktop', 'Claude Desktop'], ['bob', 'Bob']] as [Client, string][]).map(([id, label]) => (
                    <button key={id} type="button" role="tab" aria-selected={client === id} className={client === id ? 'on' : ''} onClick={() => setClient(id)}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="bz-mcp-list" data-testid="mcp-tool-list-choice">
                <div className="bz-lbl">Tool list for this connection</div>
                <div className="bz-seg" role="group" aria-label="Tool list for this connection">
                  {TOOL_LISTS.map(({ id, label }) => {
                    const count = (status?.tools ?? []).filter((t) => inList(t, id)).length;
                    return (
                      <button key={id} type="button" aria-pressed={toolList === id} className={toolList === id ? 'on' : ''} onClick={() => setToolList(id)}>
                        {label}{status ? ` (${count})` : ''}
                      </button>
                    );
                  })}
                </div>
                <p className="bz-sub">
                  {status ? <><b>{listTools.length} tools, about {num(tokensOf(listTools))} tokens</b>: </> : null}
                  {TOOL_LISTS.find((l) => l.id === toolList)?.hint}.
                  {toolList === 'all'
                    ? <>{' '}To offer fewer tools to every assistant, pick a preset or untick tools on the{' '}
                        <button type="button" className="bz-link" onClick={() => setTab('tools')}>Tools tab</button>.</>
                    : <>{' '}For advanced use: the setup gets <code>?toolset={toolList}</code>, so this one client is offered a shorter list than the others.
                        It only shortens the list: a tool that is on can still be called by name. Most people only need <b>Your choice</b>.</>}
                </p>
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
                      <code>alwaysAllow</code> lists the {allTools.length || 'available'} tools of the tool list chosen above, so Bob runs them without asking{toolList === 'read' ? '' : ', including the ones that create, update or delete'}.
                      Remove tools from the list if you want Bob to confirm those first.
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
              <div className="bz-card-h"><h3 id="sc-mcp-try-asking">Try asking</h3></div>
              <div className="bz-chips-wrap">
                {EXAMPLE_QUESTIONS.map((question) => (<span key={question} className="bz-chip-q">“{question}”</span>))}
              </div>
              <p className="bz-sub">The assistant picks the right tool. People, accounts and customers are found by partial name, ignoring case and accents.</p>
            </div>
          </>
        )}

        {tab === 'tools' && (
          <McpToolsCard status={status} presets={presets} onResetUsage={resetUsage} onChangeSelection={saveSelection} onApplyPreset={applyPreset} selectionError={selectionError} />
        )}
      </SettingsTabPanel>
    </div>
  );
}
