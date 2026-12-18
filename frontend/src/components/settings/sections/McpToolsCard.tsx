/**
 * Settings → MCP → Tools: every tool that is offered, folded by topic (utils/settings/mcpTools.ts).
 * A summary line says how many tools there are and what they cost; the topics are closed at first (remembered for
 * the browser session), a search opens every topic with a match, and "Most used" / "Largest" show one ranked list.
 * A row is one line (name, description, tokens and calls, kind); a click shows the whole description.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronDown, Search, X } from 'lucide-react';
import type { McpStatus, McpTool, McpToolKind } from '../../../services/api/mcp.api';
import { featuresLink } from '../../../utils/settings/featuresLink';
import { filterTools, groupTools, rankTools, shortCount, type ToolKindFilter, type ToolOrder } from '../../../utils/settings/mcpTools';

const KIND_META: Record<McpToolKind, { label: string; hint: string }> = {
  read: { label: 'Read', hint: 'Look things up, no changes' },
  write: { label: 'Create / update', hint: 'Adds or edits data' },
  delete: { label: 'Delete', hint: 'Removes data immediately' },
};

const OPEN_KEY = 'bx-mcp-tool-groups';
/** How many tools a ranked list ("Most used", "Largest") shows before "Show all". */
const RANKED_FIRST = 15;

const num = (n: number) => n.toLocaleString('en-US');
/** DD.MM.YYYY from an ISO time. */
export const day = (iso?: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
};

function readOpen(): Set<string> {
  try {
    const list = JSON.parse(sessionStorage.getItem(OPEN_KEY) ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function ToolRow({ tool }: { tool: McpTool }) {
  const [open, setOpen] = useState(false);
  const meta = KIND_META[tool.kind];
  const usage = tool.calls ? `${num(tool.calls)} ${tool.calls === 1 ? 'call' : 'calls'}, last ${day(tool.last_used)}` : 'not used yet';
  return (
    <button
      type="button"
      className={`bz-tool-r ${open ? 'is-open' : ''}`}
      aria-expanded={open}
      onClick={() => setOpen((v) => !v)}
      title={open ? undefined : tool.description}
      data-testid="mcp-tool-row"
    >
      <b className="bz-tool-n">{tool.name}</b>
      <span className="bz-tool-d">{tool.description}</span>
      <span className="bz-tool-meta">
        {tool.tokens != null && <>~{num(tool.tokens)} tok · </>}{usage}{tool.errors ? ` · ${num(tool.errors)} failed` : ''}
      </span>
      <span className={`bz-kind bz-kind-${tool.kind}`} title={meta.hint}>{meta.label}</span>
    </button>
  );
}

export function McpToolsCard({ status, onResetUsage }: { status: McpStatus | null; onResetUsage: () => void }) {
  const [kind, setKind] = useState<ToolKindFilter>('all');
  const [order, setOrder] = useState<ToolOrder>('default');
  const [query, setQuery] = useState('');
  const [openGroups, setOpenGroupsState] = useState<Set<string>>(readOpen);
  const [showAllRanked, setShowAllRanked] = useState(false);
  const setOpenGroups = (next: Set<string>) => {
    setOpenGroupsState(next);
    try { sessionStorage.setItem(OPEN_KEY, JSON.stringify([...next])); } catch { /* not remembered */ }
  };

  const all = useMemo(() => status?.tools ?? [], [status]);
  const shown = useMemo(() => filterTools(all, query, kind), [all, query, kind]);
  const groups = useMemo(() => groupTools(shown), [shown]);
  const ranked = useMemo(() => rankTools(shown, order), [shown, order]);
  const allTopics = useMemo(() => groupTools(all).map((g) => g.topic), [all]);
  const searching = !!query.trim();
  const totalTokens = status?.tokens_offered ?? all.reduce((s, t) => s + (t.tokens ?? 0), 0);
  const totalCalls = all.reduce((sum, t) => sum + (t.calls ?? 0), 0);
  const allOpen = allTopics.length > 0 && allTopics.every((t) => openGroups.has(t));
  const hidden = status?.hidden_tools ?? [];
  const hiddenFeatures = [...new Set(hidden.map((t) => t.feature).filter(Boolean))].sort();

  return (
    <div className="bz-card bz-mcp-tools">
      <div className="bz-card-h">
        <h3 id="sc-mcp-tools">Available tools{status ? ` (${all.length})` : ''}</h3>
        <div className="bz-seg" role="group" aria-label="Filter tools">
          {([['all', 'All'], ['read', 'Read'], ['write', 'Create / update'], ['delete', 'Delete']] as [ToolKindFilter, string][]).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={kind === id} className={kind === id ? 'on' : ''} onClick={() => setKind(id)}>{label}</button>
          ))}
        </div>
      </div>

      <div className="bz-mcp-summary" data-testid="mcp-tools-summary">
        <span>
          {status ? <b>{all.length} tools, about {shortCount(totalTokens)} tokens</b> : 'Loading tools…'}
          {status && <> · {totalCalls > 0 ? `${num(totalCalls)} ${totalCalls === 1 ? 'call' : 'calls'} counted` : 'no calls counted'}{day(status.usage_since) ? ` since ${day(status.usage_since)}` : ''}</>}
        </span>
        {status && order === 'default' && !searching && (
          <button type="button" className="bz-link" onClick={() => setOpenGroups(allOpen ? new Set() : new Set(allTopics))} aria-expanded={allOpen}>
            {allOpen ? 'Hide all' : 'Show all'}
          </button>
        )}
      </div>

      {hidden.length > 0 && (
        <p className="bz-sub" data-testid="mcp-hidden-tools">
          {hidden.length} {hidden.length === 1 ? 'tool' : 'tools'}{status?.tokens_hidden ? ` (about ${num(status.tokens_hidden)} tokens)` : ''} {hidden.length === 1 ? 'is' : 'are'} hidden because {hiddenFeatures.length === 1 ? 'its feature is' : 'their features are'} switched off
          in Settings → Admin → Features: {hiddenFeatures.join(', ')}.
        </p>
      )}

      <div className="bz-toolbar bz-mcp-toolbar">
        <div className="bz-search">
          <Search className="w-4 h-4" />
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search tools by name, topic or description…" aria-label="Search tools" />
          {query && <button type="button" onClick={() => setQuery('')} title="Clear" aria-label="Clear search"><X className="w-3.5 h-3.5" /></button>}
        </div>
        <div className="bz-seg" role="group" aria-label="Order tools">
          {([['default', 'By topic'], ['used', 'Most used'], ['size', 'Largest']] as [ToolOrder, string][]).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={order === id} className={order === id ? 'on' : ''} onClick={() => { setOrder(id); setShowAllRanked(false); }}>{label}</button>
          ))}
        </div>
        <button type="button" className="bz-pill" onClick={onResetUsage} disabled={totalCalls === 0}>Reset counts</button>
      </div>
      <p className="bz-sub bz-mcp-privacy">Only the tool name and a number are counted, on this computer; never what was asked, and nothing is sent anywhere.</p>

      <div className="bz-note bz-note-warn">
        <AlertTriangle className="w-4 h-4 flex-shrink-0" />
        <div>
          <small>
            Connected assistants can change and delete data, including accounts and notes. Keep the token private and do not expose the backend to other networks.
            Web pages in your browser cannot use the endpoint: requests from other sites are blocked.
          </small>
        </div>
      </div>

      {status && shown.length === 0 && <div className="bz-empty">{searching ? `No tools match “${query}”.` : 'No tools of this kind.'}</div>}

      {order === 'default' ? (
        <div className="bz-tgroups" data-testid="mcp-tool-groups">
          {groups.map((g) => {
            const open = searching || openGroups.has(g.topic);
            const bodyId = `mcp-topic-${g.topic.replace(/\W+/g, '-').toLowerCase()}`;
            return (
              <section key={g.topic} className={`bz-tgroup ${open ? 'is-open' : ''}`}>
                <div className="bz-tgroup-h">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={bodyId}
                    disabled={searching}
                    onClick={() => {
                      const next = new Set(openGroups);
                      if (next.has(g.topic)) next.delete(g.topic); else next.add(g.topic);
                      setOpenGroups(next);
                    }}
                  >
                    <ChevronDown className="bz-tgroup-chev w-4 h-4" aria-hidden="true" />
                    <span className="bz-tgroup-t">{g.topic}</span>
                    <span className="bz-cnt">{g.tools.length} {g.tools.length === 1 ? 'tool' : 'tools'}</span>
                    <span className="bz-tgroup-m">about {shortCount(g.tokens)} tokens{g.calls ? ` · ${num(g.calls)} ${g.calls === 1 ? 'call' : 'calls'}` : ''}</span>
                  </button>
                  {g.feature && (
                    <Link className="bz-tgroup-sw" to={featuresLink(g.feature)} title="This topic is a feature switch: switch it off to take its tools away from every assistant">
                      Feature switch
                    </Link>
                  )}
                </div>
                {open && (
                  <div id={bodyId} className="bz-tool-list">
                    {g.tools.map((t) => <ToolRow key={t.name} tool={t} />)}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="bz-tool-list bz-tool-ranked" data-testid="mcp-tool-ranked">
          {(showAllRanked ? ranked : ranked.slice(0, RANKED_FIRST)).map((t) => <ToolRow key={t.name} tool={t} />)}
          {ranked.length > RANKED_FIRST && (
            <button type="button" className="bz-pill bz-tool-more" onClick={() => setShowAllRanked((v) => !v)}>
              {showAllRanked ? `Show the first ${RANKED_FIRST}` : `Show all ${ranked.length}`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
