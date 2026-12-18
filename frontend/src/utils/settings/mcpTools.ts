/**
 * Settings → MCP → Tools: the tool list in topics (pure logic, tested in mcpTools.test.ts).
 * The backend names the topic of every tool (`topic`, `topic_feature` in GET /api/mcp/status): the core topics
 * (Find and overview, Notes, Activities, ...), one per feature switch that has tools of its own (Goals, LinkedIn
 * outreach, ...), and "Data and maintenance" last. A backend without topics puts everything into one group "Tools".
 */
import type { McpTool, McpToolKind } from '../../services/api/mcp.api';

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
