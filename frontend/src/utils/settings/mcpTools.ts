/**
 * Settings → MCP → Tools: the tool list in topics (pure logic, tested in mcpTools.test.ts).
 * The backend names the topic of every tool (`topic`, `topic_feature` in GET /api/mcp/status): the core topics
 * (Find and overview, Notes, Activities, ...), one per feature switch that has tools of its own (Goals, LinkedIn
 * outreach, ...), and "Data and maintenance" last. A backend without topics puts everything into one group "Tools".
 *
 * The hand-made choice (which tools are offered at all) is kept in the status itself: `tools` are offered,
 * `deselected_tools` are turned off by hand, `hidden_tools` belong to a switched-off feature. `toolChoiceRows` merges
 * them into one list with a state per tool; `applySelection` moves the rows after a change, so every count on the page
 * (Connect tab included) follows at once, before the server answers.
 */
import type { McpHiddenTool, McpPresetKey, McpStatus, McpTool, McpToolKind, McpToolPreset } from '../../services/api/mcp.api';

export type ToolKindFilter = 'all' | McpToolKind;
export type ToolOrder = 'default' | 'used' | 'size';

export interface ToolGroup {
  topic: string;
  /** The feature switch the topic stands for, or null for a core topic. */
  feature: string | null;
  tools: McpTool[];
  tokens: number;
  calls: number;
}

export const MAINTENANCE_TOPIC = 'Data and maintenance';
const FALLBACK_TOPIC = 'Tools';

/** "27k", "4.1k", "830": a short token count. */
export function shortCount(n: number): string {
  if (n < 1000) return String(n);
  const k = n / 1000;
  return `${k >= 10 ? Math.round(k) : Math.round(k * 10) / 10}k`;
}

/** The tools that match the kind filter and a search over name, description and topic (case-insensitive, every word). */
export function filterTools(tools: McpTool[], query: string, kind: ToolKindFilter = 'all'): McpTool[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return tools.filter((t) => {
    if (kind !== 'all' && t.kind !== kind) return false;
    if (words.length === 0) return true;
    const hay = `${t.name} ${t.name.replace(/_/g, ' ')} ${t.description} ${t.topic ?? ''}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/**
 * Tools grouped by topic: core topics first (in the order of their first tool), then the topics of feature switches,
 * then "Data and maintenance". Inside a group the tools keep the order of the server.
 */
export function groupTools(tools: McpTool[]): ToolGroup[] {
  const groups: ToolGroup[] = [];
  for (const t of tools) {
    const topic = t.topic || FALLBACK_TOPIC;
    let g = groups.find((x) => x.topic === topic);
    if (!g) {
      g = { topic, feature: t.topic_feature ?? null, tools: [], tokens: 0, calls: 0 };
      groups.push(g);
    }
    g.tools.push(t);
    g.tokens += t.tokens ?? 0;
    g.calls += t.calls ?? 0;
  }
  const rank = (g: ToolGroup) => (g.topic === MAINTENANCE_TOPIC ? 2 : g.feature ? 1 : 0);
  return groups.map((g, i) => ({ g, i })).sort((a, b) => rank(a.g) - rank(b.g) || a.i - b.i).map(({ g }) => g);
}

/** The tools in the order of the chosen ranking ("Most used", "Largest"; ties keep the server order). */
export function rankTools(tools: McpTool[], order: ToolOrder): McpTool[] {
  if (order === 'default') return tools;
  const value = (t: McpTool) => (order === 'used' ? t.calls ?? 0 : t.tokens ?? 0);
  return tools.map((t, i) => ({ t, i })).sort((a, b) => value(b.t) - value(a.t) || a.i - b.i).map(({ t }) => t);
}

// --------------------------------------------------------------------------- the hand-made choice

/** on: offered; off: turned off by hand; required: always offered; switched-off: a feature switch hides it. */
export type ToolState = 'on' | 'off' | 'required' | 'switched-off';

export interface ToolChoiceRow extends McpTool {
  state: ToolState;
  /** For switched-off rows: the label and key of the feature switch. */
  feature?: string;
  feature_key?: string;
}

const byOrder = (a: { order?: number }, b: { order?: number }) => (a.order ?? 0) - (b.order ?? 0);

/** Every tool of the server in one list (server order), with its state. */
export function toolChoiceRows(status: McpStatus | null): ToolChoiceRow[] {
  if (!status) return [];
  const rows: ToolChoiceRow[] = [
    ...status.tools.map((t): ToolChoiceRow => ({ ...t, state: t.required ? 'required' : 'on' })),
    ...(status.deselected_tools ?? []).map((t): ToolChoiceRow => ({ ...t, state: 'off' })),
    ...(status.hidden_tools ?? []).map((t): ToolChoiceRow => ({
      name: t.name, description: t.description ?? '', kind: t.kind ?? 'read', tokens: t.tokens, topic: t.topic,
      topic_feature: t.topic_feature ?? null, order: t.order, state: 'switched-off', feature: t.feature, feature_key: t.feature_key,
    })),
  ];
  // a backend without `order` keeps the order of the three lists
  return rows.every((r) => r.order != null) ? rows.sort(byOrder) : rows;
}

/** The tools turned off by hand, also those a switch hides right now (they stay off when it is switched on again). */
export function offList(status: McpStatus | null): string[] {
  if (!status) return [];
  const names = [
    ...(status.deselected_tools ?? []).map((t) => t.name),
    ...(status.hidden_tools ?? []).filter((t) => t.deselected).map((t) => t.name),
  ];
  return [...new Set(names)].sort();
}

/** A row the user can turn on or off. */
export const isChoosable = (row: ToolChoiceRow) => row.state === 'on' || row.state === 'off';

export interface SelectionSummary {
  /** Offered to assistants now, and what that list costs. */
  offered: number;
  tokens: number;
  /** Turned off by hand. */
  off: number;
  offTokens: number;
  /** Hidden by a switched-off feature. */
  switchedOff: number;
  total: number;
}

export function selectionSummary(rows: ToolChoiceRow[]): SelectionSummary {
  const sum = (list: ToolChoiceRow[]) => list.reduce((s, t) => s + (t.tokens ?? 0), 0);
  const offered = rows.filter((r) => r.state === 'on' || r.state === 'required');
  const off = rows.filter((r) => r.state === 'off');
  return {
    offered: offered.length, tokens: sum(offered), off: off.length, offTokens: sum(off),
    switchedOff: rows.filter((r) => r.state === 'switched-off').length, total: rows.length,
  };
}

/** The off list with one tool turned on or off. */
export function toggleTool(off: string[], name: string, on: boolean): string[] {
  const next = new Set(off);
  if (on) next.delete(name); else next.add(name);
  return [...next].sort();
}

/** all: every choosable tool of the topic is on; none: all off; some: mixed; locked: nothing to choose (required or switched off). */
export type TopicState = 'all' | 'none' | 'some' | 'locked';

export function topicState(rows: ToolChoiceRow[]): TopicState {
  const choosable = rows.filter(isChoosable);
  if (choosable.length === 0) return 'locked';
  const on = choosable.filter((r) => r.state === 'on').length;
  return on === choosable.length ? 'all' : on === 0 ? 'none' : 'some';
}

/** The off list with every choosable tool of a topic turned on or off; required and switched-off tools stay as they are. */
export function setTopic(off: string[], rows: ToolChoiceRow[], on: boolean): string[] {
  const next = new Set(off);
  for (const r of rows.filter(isChoosable)) {
    if (on) next.delete(r.name); else next.add(r.name);
  }
  return [...next].sort();
}

/** The status as the server will report it after the off list was saved: rows moved between offered and turned off, tokens recounted. */
export function applySelection(status: McpStatus, off: string[]): McpStatus {
  const offSet = new Set(off);
  const every = [...status.tools, ...(status.deselected_tools ?? [])];
  const sorted = every.every((t) => t.order != null) ? [...every].sort(byOrder) : every;
  const tools = sorted.filter((t) => t.required || !offSet.has(t.name));
  const deselected = sorted.filter((t) => !t.required && offSet.has(t.name));
  const sum = (list: { tokens?: number }[]) => list.reduce((s, t) => s + (t.tokens ?? 0), 0);
  const hidden: McpHiddenTool[] = (status.hidden_tools ?? []).map((t) => ({ ...t, deselected: offSet.has(t.name) }));
  return { ...status, tools, deselected_tools: deselected, hidden_tools: hidden, tokens_offered: sum(tools), tokens_deselected: sum(deselected) };
}

// ------------------------------------------------------------------ presets

export type PresetChoice = McpPresetKey | 'custom';

/** Every tool the server knows, in all three lists (offered, turned off by hand, hidden by a switch). */
export function knownTools(status: McpStatus | null): string[] {
  if (!status) return [];
  return [...new Set([
    ...status.tools.map((t) => t.name),
    ...(status.deselected_tools ?? []).map((t) => t.name),
    ...(status.hidden_tools ?? []).map((t) => t.name),
  ])].sort();
}

/** The off list that makes the choice exactly this preset: every known tool outside it (required tools never). */
export function presetOff(status: McpStatus | null, preset: McpToolPreset): string[] {
  const keep = new Set(preset.tools);
  const required = new Set((status?.tools ?? []).filter((t) => t.required).map((t) => t.name));
  return knownTools(status).filter((n) => !keep.has(n) && !required.has(n));
}

/** The preset whose choice equals the current one, else `custom`. */
export function activePreset(status: McpStatus | null, presets: McpToolPreset[]): PresetChoice {
  if (!status || presets.length === 0) return 'custom';
  const off = offList(status).join('\n');
  return presets.find((p) => presetOff(status, p).join('\n') === off)?.key ?? 'custom';
}

/** What a preset would offer with the current feature switches: tools and about how many tokens. */
export function presetCost(status: McpStatus | null, preset: McpToolPreset): { tools: number; tokens: number } {
  if (!status) return { tools: 0, tokens: 0 };
  const keep = new Set(preset.tools);
  const rows = [...status.tools, ...(status.deselected_tools ?? [])].filter((t) => keep.has(t.name));
  return { tools: rows.length, tokens: rows.reduce((s, t) => s + (t.tokens ?? 0), 0) };
}
