/** Pure helpers for the agent chat UI. */

const LABELS: Record<string, string> = {
  bublex_find: 'Looking up names',
  bublex_get_account_overview: 'Reading the account',
  bublex_get_account_brief: 'Reading the account brief',
  bublex_get_person_overview: 'Reading the person',
  bublex_get_customer_overview: 'Reading the customer contact',
  bublex_list_accounts: 'Listing accounts',
  bublex_list_notes: 'Listing notes',
  bublex_get_note: 'Reading a note',
  bublex_search_notes: 'Searching notes',
  bublex_search_wiki: 'Searching the wiki',
  bublex_get_wiki_page: 'Reading a wiki page',
  bublex_list_action_items: 'Listing activities',
  bublex_list_people: 'Listing people',
  bublex_list_customers: 'Listing customer contacts',
  bublex_get_notifications: 'Checking the Today digest',
  bublex_check_duplicates: 'Checking for duplicates',
  bublex_get_opportunity_summary: 'Reading the pipeline',
  bublex_list_opportunities: 'Listing opportunities',
  bublex_create_customer: 'Add customer contact',
  bublex_update_customer: 'Link customer contact to the account',
  bublex_create_note: 'Create note',
  bublex_update_note: 'Update note',
  bublex_create_action_item: 'Create activity',
  bublex_update_action_item: 'Update activity',
};

/** Tools were called synaptik_* before the rename; saved chat history still has the old names. */
export function normalizeToolName(name: string): string {
  return name.startsWith('synaptik_') ? `bublex_${name.slice('synaptik_'.length)}` : name;
}

export function toolLabel(name: string): string {
  const current = normalizeToolName(name);
  return LABELS[current] ?? current.replace(/^bublex_/, '').replace(/_/g, ' ');
}

/** One short line describing the arguments of a tool call (for the step list and the confirmation card). */
export function argsSummary(args: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(args ?? {})) {
    if (value === null || value === undefined || value === '') continue;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    parts.push(`${key}: ${text.length > 60 ? `${text.slice(0, 57)}...` : text}`);
  }
  return parts.join(' · ');
}

/** The chat panel's three sizes, in the order the size button cycles through them. */
export type AgentSize = 'compact' | 'wide' | 'full';
export const SIZE_ORDER: AgentSize[] = ['compact', 'wide', 'full'];
export function nextSize(size: AgentSize): AgentSize {
  return SIZE_ORDER[(SIZE_ORDER.indexOf(size) + 1) % SIZE_ORDER.length];
}

/** Local models that report tool support well enough for the agent; everything else gets a hint. */
export function modelHint(name: string): string | null {
  const n = name.toLowerCase();
  if (/embed/.test(n)) return 'Embedding model, cannot chat';
  if (/^gemma3|german|llama3\.2:1b|tinyllama/.test(n)) return 'May not support tools';
  return null;
}

const CUT_SUFFIX = /\.\.\. \[truncated[^\]]*\]\s*$|\.\.\.\s*$/;

/** Close a JSON text that was cut off (strings, arrays, objects), so a long result can still be shown formatted. */
export function repairJson(text: string): string | null {
  const t = text.replace(CUT_SUFFIX, '').trimEnd();
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const ch of t) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') stack.pop();
  }
  if (stack.length === 0 && !inString) return t;
  let out = t + (inString ? '"' : '');
  // drop a dangling key, colon or comma left by the cut
  out = out.replace(/,\s*$/, '').replace(/,?\s*"[^"]*"\s*:\s*$/, '').replace(/,\s*"[^"]*"$/, (m) => (stack[stack.length - 1] === ']' ? m : ''));
  return out.replace(/,\s*$/, '') + stack.reverse().join('');
}

/** Parse a tool result (JSON text, possibly cut off at the end) into a value; null when it is not JSON. */
export function parseResult(text: string | undefined): unknown | null {
  if (!text) return null;
  const t = text.trim();
  if (!(t.startsWith('{') || t.startsWith('['))) return null;
  for (const candidate of [t, repairJson(t)]) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      /* try the repaired text next */
    }
  }
  return null;
}

export type ViewNode =
  | { type: 'scalar'; text: string; kind: 'string' | 'number' | 'boolean' | 'null' }
  | { type: 'list'; items: ViewNode[] }
  | { type: 'object'; entries: { key: string; value: ViewNode }[] };

const MAX_DEPTH = 5;
const MAX_ITEMS = 40;

/** A display tree for a JSON value: long lists are cut with a count, deep structures are flattened to text. */
export function toViewNode(value: unknown, depth = 0): ViewNode {
  if (value === null || value === undefined) return { type: 'scalar', text: 'null', kind: 'null' };
  if (typeof value === 'number') return { type: 'scalar', text: String(value), kind: 'number' };
  if (typeof value === 'boolean') return { type: 'scalar', text: String(value), kind: 'boolean' };
  if (typeof value === 'string') return { type: 'scalar', text: value, kind: 'string' };
  if (depth >= MAX_DEPTH) return { type: 'scalar', text: JSON.stringify(value), kind: 'string' };
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((v) => toViewNode(v, depth + 1));
    if (value.length > MAX_ITEMS) items.push({ type: 'scalar', text: `... ${value.length - MAX_ITEMS} more`, kind: 'null' });
    return { type: 'list', items };
  }
  return {
    type: 'object',
    entries: Object.entries(value as Record<string, unknown>).map(([key, v]) => ({ key, value: toViewNode(v, depth + 1) })),
  };
}

/** One-line headline for a result: "total 109 · 3 notes", used in the collapsed step. Empty when nothing useful. */
export function resultHeadline(text: string | undefined): string {
  const value = parseResult(text);
  if (value === null) return '';
  if (Array.isArray(value)) return `${value.length} items`;
  if (typeof value !== 'object') return '';
  const obj = value as Record<string, unknown>;
  const parts: string[] = [];
  if (obj.created === true) parts.push('created');
  if (obj.created === false) parts.push('already exists');
  if (obj.deleted === true) parts.push('deleted');
  for (const [key, v] of Object.entries(obj)) {
    if (Array.isArray(v)) parts.push(`${v.length} ${key}`);
    else if (key === 'total' && typeof v === 'number') parts.push(`total ${v}`);
  }
  return parts.slice(0, 3).join(' · ');
}

// ---------------------------------------------------------------------------------------------- jq-style text

export type JqToken = { text: string; kind: 'key' | 'string' | 'number' | 'boolean' | 'null' | 'punct' };

/** Pretty-printed JSON as coloured tokens, one line per entry, 2-space indent (like `jq .`). */
export function jqLines(value: unknown, maxLines = 400): JqToken[][] {
  const lines: JqToken[][] = [];
  const push = (line: JqToken[]) => { if (lines.length < maxLines) lines.push(line); };
  const scalar = (v: unknown): JqToken => {
    if (v === null || v === undefined) return { text: 'null', kind: 'null' };
    if (typeof v === 'number') return { text: String(v), kind: 'number' };
    if (typeof v === 'boolean') return { text: String(v), kind: 'boolean' };
    return { text: JSON.stringify(v), kind: 'string' };
  };
  const walk = (v: unknown, indent: number, prefix: JqToken[], comma: boolean) => {
    const pad: JqToken = { text: '  '.repeat(indent), kind: 'punct' };
    const tail: JqToken[] = comma ? [{ text: ',', kind: 'punct' }] : [];
    if (v !== null && typeof v === 'object') {
      const isArray = Array.isArray(v);
      const entries = isArray ? (v as unknown[]).map((x, i) => [String(i), x] as [string, unknown]) : Object.entries(v as Record<string, unknown>);
      const [open, close] = isArray ? ['[', ']'] : ['{', '}'];
      if (entries.length === 0) { push([pad, ...prefix, { text: `${open}${close}`, kind: 'punct' }, ...tail]); return; }
      push([pad, ...prefix, { text: open, kind: 'punct' }]);
      entries.forEach(([k, x], i) => {
        const keyTokens: JqToken[] = isArray ? [] : [{ text: JSON.stringify(k), kind: 'key' }, { text: ': ', kind: 'punct' }];
        walk(x, indent + 1, keyTokens, i < entries.length - 1);
      });
      push([pad, { text: close, kind: 'punct' }, ...tail]);
      return;
    }
    push([pad, ...prefix, scalar(v), ...tail]);
  };
  walk(value, 0, [], false);
  if (lines.length >= maxLines) lines.push([{ text: '... (cut)', kind: 'null' }]);
  return lines;
}

// ---------------------------------------------------------------------------------------------- source links

export interface SourceLink { key: string; label: string; href: string; kind: 'note' | 'activity' | 'account' | 'opportunity' }

const asNumber = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const asText = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * Links to the notes, activities, accounts and opportunities that appear in tool results.
 * Heuristic on the shape the MCP tools return (id + title, account_id / account.id), most useful first.
 */
export function extractSources(results: unknown[], limit = 12): SourceLink[] {
  const out = new Map<string, SourceLink>();
  const add = (link: SourceLink) => { if (!out.has(link.key)) out.set(link.key, link); };

  const visit = (v: unknown, hint: string, parentAccount: number | null, depth: number) => {
    if (depth > 8 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x) => visit(x, hint, parentAccount, depth + 1)); return; }
    const o = v as Record<string, unknown>;
    const accountObj = o.account && typeof o.account === 'object' ? (o.account as Record<string, unknown>) : null;
    const accountId = asNumber(o.account_id) ?? asNumber(accountObj?.id) ?? parentAccount;
    const id = asNumber(o.id);
    const title = asText(o.title) || asText(o.name);

    if (id !== null && title) {
      const looksNote = hint === 'notes' || hint === 'note' || 'meeting_type' in o || 'content_preview' in o || 'preview' in o;
      const looksActivity = hint === 'action_items' || hint === 'activities' || hint === 'action_item' || 'due_time' in o || ('status' in o && 'due_date' in o) || 'include_in_calendar' in o;
      const looksOpportunity = hint === 'opportunities' || 'stage' in o;
      if (looksActivity) add({ key: `a${id}`, label: title, href: `/activity?edit=${id}`, kind: 'activity' });
      else if (looksOpportunity) add({ key: `o${id}`, label: title, href: `/opportunities/${id}`, kind: 'opportunity' });
      else if (looksNote && accountId !== null) add({ key: `n${id}`, label: title, href: `/?account=${accountId}&note=${id}`, kind: 'note' });
      else if ((hint === 'accounts' || 'regional_zuordnung' in o || 'region' in o) && !looksNote) add({ key: `c${id}`, label: title, href: `/accounts/${id}`, kind: 'account' });
    }
    // list tools return {items, entity: 'notes' | 'action_items' | ...}: the rows keep the hint of their entity
    const entity = typeof o.entity === 'string' ? o.entity : '';
    for (const [key, child] of Object.entries(o)) visit(child, key === 'items' && entity ? entity : key, accountId, depth + 1);
  };

  results.forEach((r) => visit(r, '', null, 0));
  // account links last: notes and activities are the proof, the account is context
  const rank = { note: 0, activity: 1, opportunity: 2, account: 3 } as const;
  return [...out.values()].sort((a, b) => rank[a.kind] - rank[b.kind]).slice(0, limit);
}

// ---------------------------------------------------------------------------------------------- tool selection

export const MAX_AGENT_TOOLS = 25;

/** Tick or untick a tool; ticking is refused (list unchanged) once `max` are selected. */
export function toggleTool(selected: string[], name: string, max: number | null = MAX_AGENT_TOOLS): string[] {
  if (selected.includes(name)) return selected.filter((n) => n !== name);
  return max !== null && selected.length >= max ? selected : [...selected, name];
}

/** The warning under the local tool list when the selected tool definitions are large (only a warning, never a limit), else null. */
export function localToolWarning(tokens: number, hint: number | null): string | null {
  if (hint === null || tokens <= hint) return null;
  const k = `${Math.round(tokens / 1000)}k`;
  return `The tool descriptions alone are about ${k} tokens, sent with every message. Bublex gives the model a context window that fits them, which needs more memory and makes answers slower; small models may also pick the wrong tool more often. Fine for larger models with a long context; otherwise choose a smaller preset.`;
}

/** "~9k tokens" for the tools header (under 1,000: "~800 tokens"). */
export function tokenLabel(tokens: number): string {
  return tokens < 1000 ? `~${tokens} tokens` : `~${Math.round(tokens / 1000)}k tokens`;
}

/** "25 of 111" (local, limited) or "all 111" / "87 of 111" (external, no limit): the header text for the chosen model. */
export function toolCountLabel(count: number, total: number): string {
  return count >= total ? `all ${total} tools` : `${count} of ${total} tools`;
}

// ---------------------------------------------------------------------------------------------- readable arguments

const KEY_LABELS: Record<string, string> = {
  account_id: 'Account', account_ids: 'Accounts', add_account_ids: 'Add to accounts', remove_account_ids: 'Remove from accounts',
  assigned_person_ids: 'Assigned colleagues', person_ids: 'Colleagues', add_person_ids: 'Add colleagues', remove_person_ids: 'Remove colleagues',
  customer_ids: 'Customer contacts', add_customer_ids: 'Add customer contacts', remove_customer_ids: 'Remove customer contacts', customer_id: 'Customer contact',
  note_id: 'Note', note_ids: 'Linked notes', source_note_id: 'From note', target_note_id: 'To note', parent_note_id: 'Parent note',
  action_item_id: 'Activity', due_date: 'Due date', due_time: 'Start time', due_end_time: 'End time', meeting_type: 'Meeting type',
  include_in_calendar: 'In calendar', is_sensitive: 'Sensitive', is_archived: 'Archived', link_type: 'Link type', opportunity_id: 'Opportunity',
};

export function humanKey(key: string): string {
  if (KEY_LABELS[key]) return KEY_LABELS[key];
  const text = key.replace(/_/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type NameKind = 'account' | 'person' | 'customer' | 'note';
const ARG_KIND: Record<string, NameKind> = {
  account_id: 'account', account_ids: 'account', add_account_ids: 'account', remove_account_ids: 'account',
  assigned_person_ids: 'person', person_ids: 'person', add_person_ids: 'person', remove_person_ids: 'person', assigned_person_id: 'person',
  customer_ids: 'customer', add_customer_ids: 'customer', remove_customer_ids: 'customer', customer_id: 'customer',
  note_id: 'note', note_ids: 'note', source_note_id: 'note', target_note_id: 'note', parent_note_id: 'note',
};
const HINT_KIND: Record<string, NameKind> = {
  account: 'account', accounts: 'account',
  team: 'person', people: 'person', persons: 'person', person: 'person', assigned_persons: 'person',
  customers: 'customer', customer: 'customer', assigned_customers: 'customer',
  notes: 'note', note: 'note', latest_notes: 'note',
};

/** id -> name lookup built from tool results: keys look like `account:2`, so a confirmation can say HARBOR INSURANCE, not 2. */
export function buildNameIndex(results: unknown[]): Record<string, string> {
  const out: Record<string, string> = {};
  const visit = (v: unknown, hint: string, depth: number) => {
    if (depth > 8 || v === null || typeof v !== 'object') return;
    if (Array.isArray(v)) { v.forEach((x) => visit(x, hint, depth + 1)); return; }
    const o = v as Record<string, unknown>;
    const id = typeof o.id === 'number' ? o.id : null;
    const label = typeof o.name === 'string' ? o.name : typeof o.title === 'string' ? o.title : '';
    const kind = HINT_KIND[hint];
    if (id !== null && label && kind) out[`${kind}:${id}`] = label;
    if (typeof o.account_id === 'number' && typeof o.account_name === 'string') out[`account:${o.account_id}`] = o.account_name;
    for (const [key, child] of Object.entries(o)) visit(child, key, depth + 1);
  };
  results.forEach((r) => visit(r, '', 0));
  return out;
}

/** Text for one value of a tool argument: ids become "Name (#id)" when the name is known. */
export function argDisplay(key: string, value: unknown, names: Record<string, string>): string {
  if (typeof value === 'number' && ARG_KIND[key]) {
    const name = names[`${ARG_KIND[key]}:${value}`];
    return name ? `${name} (#${value})` : `#${value}`;
  }
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  return JSON.stringify(value);
}

const ARG_FIRST = ['title', 'name', 'account_id', 'account_ids', 'action_item_id', 'note_id', 'status', 'due_date', 'due_time', 'meeting_type'];
const ARG_LAST = ['description', 'content'];

/** The arguments worth showing, in reading order: title and account first, long text last, empties dropped. */
export function orderedArgs(args: Record<string, unknown>): [string, unknown][] {
  const rank = (k: string) => (ARG_FIRST.includes(k) ? ARG_FIRST.indexOf(k) : ARG_LAST.includes(k) ? 1000 + ARG_LAST.indexOf(k) : 100);
  return Object.entries(args ?? {})
    .filter(([, v]) => !(v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0)))
    .sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0]));
}

// ---------------------------------------------------------------------------------------------- dictation

/** Add dictated text to what is already typed: one space (or a line break after a full line), never doubled. */
export function appendDictation(current: string, text: string): string {
  const add = text.trim();
  if (!add) return current;
  if (!current.trim()) return add;
  const sep = /[\s]$/.test(current) ? '' : ' ';
  return `${current}${sep}${add}`;
}

// ---------------------------------------------------------------------------------------------- provider URLs

/** Claude takes the host; OpenAI-compatible servers take the base that holds /models (any server can be typed instead). */
export const DEFAULT_URL: Record<string, string> = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com/v1' };

/** The URL the form should show after the user picks a type: the default API of Claude and OpenAI-compatible (Bob has no URL). */
export function defaultUrlFor(kind: string, current: string): string {
  if (DEFAULT_URL[kind]) return DEFAULT_URL[kind];
  if (kind === 'bob') return '';
  return current;
}

// ---------------------------------------------------------------------------------------------- Bob Shell key file

export interface BobKeyFile { apikey: string; expiresAt?: string; name?: string }

/** Read the key file the Bob Shell portal hands out ({name, description, createdAt, apikey, expiresAt}); null when it is not one. */
export function parseBobKeyFile(text: string): BobKeyFile | null {
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    const key = typeof data.apikey === 'string' ? data.apikey.trim() : typeof data.apiKey === 'string' ? data.apiKey.trim() : '';
    if (key.length < 20 || /\s/.test(key)) return null;
    return {
      apikey: key,
      expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : undefined,
      name: typeof data.name === 'string' ? data.name : undefined,
    };
  } catch {
    return null;
  }
}

/** "expires 5 Feb 2027 (73 days)" / "expired 3 days ago" / "" */
export function expiryLabel(expiresAt: string | null | undefined, daysLeft: number | null | undefined): string {
  if (!expiresAt) return '';
  const date = new Date(expiresAt);
  const when = Number.isNaN(date.getTime()) ? expiresAt.slice(0, 10) : date.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
  if (daysLeft === null || daysLeft === undefined) return `expires ${when}`;
  if (daysLeft < 0) return `expired ${when}`;
  return `expires ${when} (${daysLeft} ${daysLeft === 1 ? 'day' : 'days'})`;
}
