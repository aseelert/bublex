/**
 * Settings → MCP → Tools: every tool of the server, folded by topic (utils/settings/mcpTools.ts), with the hand-made
 * choice of which tools are offered at all.
 * A checkbox per tool and per topic turns tools on or off for every MCP client and the AI Bubbler (saved at once,
 * PUT /api/mcp-settings/tools); "Reset to default" offers everything again (with Undo). The summary line says how many
 * tools and tokens the choice offers. Required tools (bublex_find, bublex_get_sponsorship) cannot be turned off; tools
 * of a switched-off feature stay off and link to their switch.
 * The topics are closed at first (remembered for the browser session), a search opens every topic with a match, and
 * "Most used" / "Largest" show one ranked list. A click on a row shows the whole description.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, ChevronDown, RotateCcw, Search, X } from 'lucide-react';
import type { McpStatus, McpToolKind } from '../../../services/api/mcp.api';
import { featuresLink } from '../../../utils/settings/featuresLink';
import {
  filterTools, groupTools, isChoosable, offList, rankTools, selectionSummary, setTopic, shortCount, toggleTool, toolChoiceRows, topicState,
  type ToolChoiceRow, type ToolKindFilter, type ToolOrder,
} from '../../../utils/settings/mcpTools';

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

function ToolRow({ tool, onToggle }: { tool: ToolChoiceRow; onToggle: (on: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const meta = KIND_META[tool.kind];
  const usage = tool.state === 'switched-off' ? '' : tool.calls ? `${num(tool.calls)} ${tool.calls === 1 ? 'call' : 'calls'}, last ${day(tool.last_used)}` : 'not used yet';
  const checked = tool.state === 'on' || tool.state === 'required';
  const why = tool.state === 'required'
    ? 'Every assistant needs this tool (it turns names into ids), so it cannot be turned off'
    : tool.state === 'switched-off'
      ? `Hidden because the feature “${tool.feature}” is switched off in Settings → Admin → Features`
      : checked ? 'Offered to assistants: click to turn it off' : 'Turned off: not offered, a call is refused. Click to offer it again';
  return (
    <div className={`bz-tool-line is-${tool.state}`} data-testid="mcp-tool-line">
      <input
        type="checkbox"
        className="bz-tool-cb"
        checked={checked}
        disabled={!isChoosable(tool)}
        onChange={(e) => onToggle(e.target.checked)}
        aria-label={`Offer ${tool.name}`}
        title={why}
        data-testid="mcp-tool-check"
      />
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
          {tool.state === 'required' && <span className="bz-tool-req" title={why}>Required · </span>}
          {tool.tokens != null && <>~{num(tool.tokens)} tok</>}{usage ? ` · ${usage}` : ''}{tool.errors ? ` · ${num(tool.errors)} failed` : ''}
        </span>
        <span className={`bz-kind bz-kind-${tool.kind}`} title={meta.hint}>{meta.label}</span>
      </button>
      {tool.state === 'switched-off' && tool.feature_key && (
        <Link className="bz-tool-why" to={featuresLink(tool.feature_key)} title={why}>Switched off: {tool.feature}</Link>
      )}
    </div>
  );
}

/** The checkbox of a topic: on, off or mixed (indeterminate). */
function TopicCheck({ rows, topic, onChange }: { rows: ToolChoiceRow[]; topic: string; onChange: (on: boolean) => void }) {
  const state = topicState(rows);
  return (
    <input
      type="checkbox"
      className="bz-tool-cb bz-tgroup-cb"
      ref={(el) => { if (el) el.indeterminate = state === 'some'; }}
      checked={state === 'all' || (state === 'locked' && rows.some((r) => r.state === 'required'))}
      disabled={state === 'locked'}
      onChange={() => onChange(state !== 'all')}
      aria-label={state === 'all' ? `Turn off every tool of ${topic}` : `Offer every tool of ${topic}`}
      title={state === 'locked' ? 'Nothing to choose here: the tools are required or their feature is switched off' : state === 'all' ? 'Turn off the whole topic' : 'Offer the whole topic'}
      data-testid="mcp-topic-check"
    />
  );
}

export function McpToolsCard({ status, onResetUsage, onChangeSelection, onResetSelection, selectionError }: {
  status: McpStatus | null;
  onResetUsage: () => void;
  /** Save a new list of tools turned off by hand (the page updates at once). */
  onChangeSelection: (off: string[]) => void;
  /** "Reset to default": offer every tool again. */
  onResetSelection: () => void;
  selectionError?: string | null;
}) {
  const [kind, setKind] = useState<ToolKindFilter>('all');
  const [order, setOrder] = useState<ToolOrder>('default');
  const [query, setQuery] = useState('');
  const [openGroups, setOpenGroupsState] = useState<Set<string>>(readOpen);
  const [showAllRanked, setShowAllRanked] = useState(false);
  const setOpenGroups = (next: Set<string>) => {
    setOpenGroupsState(next);
    try { sessionStorage.setItem(OPEN_KEY, JSON.stringify([...next])); } catch { /* not remembered */ }
  };

  const all = useMemo(() => toolChoiceRows(status), [status]);
  const off = useMemo(() => offList(status), [status]);
  const shown = useMemo(() => filterTools(all, query, kind) as ToolChoiceRow[], [all, query, kind]);
  const groups = useMemo(() => groupTools(shown), [shown]);
  const ranked = useMemo(() => rankTools(shown, order) as ToolChoiceRow[], [shown, order]);
  const allTopics = useMemo(() => groupTools(all).map((g) => g.topic), [all]);
  const summary = useMemo(() => selectionSummary(all), [all]);
  const searching = !!query.trim();
  const totalCalls = all.reduce((sum, t) => sum + (t.calls ?? 0), 0);
  const allOpen = allTopics.length > 0 && allTopics.every((t) => openGroups.has(t));
  const hidden = status?.hidden_tools ?? [];
  const hiddenFeatures = [...new Set(hidden.map((t) => t.feature).filter(Boolean))].sort();
  const toggle = (name: string, on: boolean) => onChangeSelection(toggleTool(off, name, on));

  return (
    <div className="bz-card bz-mcp-tools">
      <div className="bz-card-h">
        <h3 id="sc-mcp-tools">Available tools{status ? ` (${summary.offered} of ${summary.total})` : ''}</h3>
        <div className="bz-seg" role="group" aria-label="Filter tools">
          {([['all', 'All'], ['read', 'Read'], ['write', 'Create / update'], ['delete', 'Delete']] as [ToolKindFilter, string][]).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={kind === id} className={kind === id ? 'on' : ''} onClick={() => setKind(id)}>{label}</button>
          ))}
        </div>
      </div>

      <div className="bz-mcp-summary" data-testid="mcp-tools-summary">
        <span>
          {status ? <b>{summary.offered} of {summary.total} tools offered, about {shortCount(summary.tokens)} tokens</b> : 'Loading tools…'}
          {status && summary.off > 0 && <> · {summary.off} turned off here (about {shortCount(summary.offTokens)} tokens)</>}
          {status && summary.switchedOff > 0 && <> · {summary.switchedOff} hidden by switches</>}
          {status && <> · {totalCalls > 0 ? `${num(totalCalls)} ${totalCalls === 1 ? 'call' : 'calls'} counted` : 'no calls counted'}{day(status.usage_since) ? ` since ${day(status.usage_since)}` : ''}</>}
        </span>
        {status && off.length > 0 && (
          <button type="button" className="bz-pill" onClick={onResetSelection} data-testid="mcp-tools-reset" title="Offer every tool again (feature switches still decide)">
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" /> Reset to default
          </button>
        )}
        {status && order === 'default' && !searching && (
          <button type="button" className="bz-link" onClick={() => setOpenGroups(allOpen ? new Set() : new Set(allTopics))} aria-expanded={allOpen}>
            {allOpen ? 'Hide all' : 'Show all'}
          </button>
        )}
      </div>
      <p className="bz-sub bz-mcp-choice">
        Tick the tools assistants may use. A tool you turn off is not offered to any MCP client or the AI Bubbler, and a call to it is refused.
        The short lists a connection can pick on the Connect tab (Daily work, Read only) only contain tools that are on here.
        {' '}<b>bublex_find</b> and <b>bublex_get_sponsorship</b> are required and stay on.
      </p>
      {selectionError && <div className="bz-note bz-note-bad" role="alert"><div><small>{selectionError}</small></div></div>}

      {hidden.length > 0 && (
        <p className="bz-sub" data-testid="mcp-hidden-tools">
          {hidden.length} {hidden.length === 1 ? 'tool' : 'tools'}{status?.tokens_hidden ? ` (about ${num(status.tokens_hidden)} tokens)` : ''} {hidden.length === 1 ? 'is' : 'are'} hidden because {hiddenFeatures.length === 1 ? 'its feature is' : 'their features are'} switched off
          in Settings → Admin → Features: {hiddenFeatures.join(', ')}. They are listed greyed out, with a link to their switch.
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
            const rows = g.tools as ToolChoiceRow[];
            const onRows = rows.filter((t) => t.state === 'on' || t.state === 'required');
            const onTokens = onRows.reduce((sum, t) => sum + (t.tokens ?? 0), 0);
            const switchedOff = rows.filter((t) => t.state === 'switched-off').length;
            const available = rows.length - switchedOff;
            const count = available === 0 || onRows.length === available
              ? `${available || rows.length} ${(available || rows.length) === 1 ? 'tool' : 'tools'}`
              : `${onRows.length} of ${available} on`;
            return (
              <section key={g.topic} className={`bz-tgroup ${open ? 'is-open' : ''}`} data-testid="mcp-topic">
                <div className="bz-tgroup-h">
                  <TopicCheck rows={rows} topic={g.topic} onChange={(on) => onChangeSelection(setTopic(off, rows, on))} />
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
                    <span className="bz-cnt">{count}</span>
                    <span className="bz-tgroup-m">
                      {available === 0 ? 'switched off' : `about ${shortCount(onTokens)} tokens`}
                      {available > 0 && switchedOff > 0 ? ` · ${switchedOff} switched off` : ''}
                      {g.calls ? ` · ${num(g.calls)} ${g.calls === 1 ? 'call' : 'calls'}` : ''}
                    </span>
                  </button>
                  {g.feature && (
                    <Link className="bz-tgroup-sw" to={featuresLink(g.feature)} title="This topic is a feature switch: switch it off to take its tools away from every assistant">
                      Feature switch
                    </Link>
                  )}
                </div>
                {open && (
                  <div id={bodyId} className="bz-tool-list">
                    {rows.map((t) => <ToolRow key={t.name} tool={t} onToggle={(on) => toggle(t.name, on)} />)}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <div className="bz-tool-list bz-tool-ranked" data-testid="mcp-tool-ranked">
          {(showAllRanked ? ranked : ranked.slice(0, RANKED_FIRST)).map((t) => <ToolRow key={t.name} tool={t} onToggle={(on) => toggle(t.name, on)} />)}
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
