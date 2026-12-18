// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { McpTool } from '../../services/api/mcp.api';
import { filterTools, groupTools, rankTools, shortCount } from './mcpTools';

const tool = (name: string, topic: string, extra: Partial<McpTool> = {}): McpTool => ({
  name, description: `Does ${name}`, kind: 'read', topic, topic_feature: null, tokens: 100, calls: 0, ...extra,
});

const TOOLS: McpTool[] = [
  tool('bublex_find', 'Find and overview', { calls: 3 }),
  tool('bublex_list_goals', 'Goals', { topic_feature: 'goals', tokens: 300 }),
  tool('bublex_list_notes', 'Notes', { calls: 10 }),
  tool('bublex_import_csv', 'Data and maintenance', { kind: 'write' }),
  tool('bublex_delete_note', 'Notes', { kind: 'delete', tokens: 50 }),
  tool('bublex_list_webhooks', 'Outgoing webhooks', { topic_feature: 'webhooks' }),
];

describe('MCP tool list', () => {
  it('groups by topic: core first, then switches, maintenance last', () => {
    const groups = groupTools(TOOLS);
    expect(groups.map((g) => g.topic)).toEqual(['Find and overview', 'Notes', 'Goals', 'Outgoing webhooks', 'Data and maintenance']);
    const notes = groups[1];
    expect(notes.tools.map((t) => t.name)).toEqual(['bublex_list_notes', 'bublex_delete_note']);
    expect(notes.tokens).toBe(150);
    expect(notes.calls).toBe(10);
    expect(groups[2].feature).toBe('goals');
  });

  it('puts tools of an older backend without topics into one group', () => {
    const groups = groupTools([{ name: 'a', description: '', kind: 'read' }]);
    expect(groups.map((g) => g.topic)).toEqual(['Tools']);
  });

  it('searches name (with or without underscores), description and topic, and filters by kind', () => {
    expect(filterTools(TOOLS, 'list notes').map((t) => t.name)).toEqual(['bublex_list_notes']);
    expect(filterTools(TOOLS, 'GOALS').map((t) => t.name)).toEqual(['bublex_list_goals']);
    expect(filterTools(TOOLS, 'webhooks').length).toBe(1);
    expect(filterTools(TOOLS, '', 'delete').map((t) => t.name)).toEqual(['bublex_delete_note']);
    expect(filterTools(TOOLS, 'note', 'read').map((t) => t.name)).toEqual(['bublex_list_notes']);
    expect(filterTools(TOOLS, 'zzz')).toEqual([]);
  });

  it('ranks by calls or size, ties in server order', () => {
    expect(rankTools(TOOLS, 'used').slice(0, 2).map((t) => t.name)).toEqual(['bublex_list_notes', 'bublex_find']);
    expect(rankTools(TOOLS, 'size')[0].name).toBe('bublex_list_goals');
    expect(rankTools(TOOLS, 'default')).toBe(TOOLS);
  });

  it('writes short counts', () => {
    expect(shortCount(830)).toBe('830');
    expect(shortCount(4120)).toBe('4.1k');
    expect(shortCount(27340)).toBe('27k');
  });
});
