// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { McpStatus, McpTool, McpToolPreset } from '../../services/api/mcp.api';
import {
  activePreset, knownTools, presetCost, presetOff,
  applySelection, filterTools, groupTools, offList, rankTools, selectionSummary, setTopic, shortCount, toggleTool, toolChoiceRows, topicState,
} from './mcpTools';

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

const status = (extra: Partial<McpStatus> = {}): McpStatus => ({
  running: true, name: 'bublex', version: '1', endpoint: 'http://localhost:8000/mcp', transport: 'streamable-http', protocol_versions: [],
  tools: [
    tool('bublex_find', 'Find and overview', { order: 0, required: true, tokens: 200 }),
    tool('bublex_list_notes', 'Notes', { order: 1, tokens: 150 }),
    tool('bublex_get_note', 'Notes', { order: 3, tokens: 120 }),
  ],
  deselected_tools: [tool('bublex_create_note', 'Notes', { order: 2, kind: 'write', tokens: 300 })],
  hidden_tools: [
    { name: 'bublex_list_goals', feature: 'Goals', feature_key: 'goals', tokens: 90, topic: 'Goals', topic_feature: 'goals', order: 4, kind: 'read', description: 'Goals', deselected: true },
    { name: 'bublex_get_goal', feature: 'Goals', feature_key: 'goals', tokens: 80, topic: 'Goals', topic_feature: 'goals', order: 5 },
  ],
  tokens_offered: 470, tokens_deselected: 300, tokens_hidden: 170,
  ...extra,
});

describe('MCP tool choice', () => {
  it('merges offered, turned-off and switched-off tools in server order with a state each', () => {
    const rows = toolChoiceRows(status());
    expect(rows.map((r) => `${r.name}:${r.state}`)).toEqual([
      'bublex_find:required', 'bublex_list_notes:on', 'bublex_create_note:off', 'bublex_get_note:on',
      'bublex_list_goals:switched-off', 'bublex_get_goal:switched-off',
    ]);
    expect(rows[4].feature_key).toBe('goals');
    expect(rows[5].kind).toBe('read'); // an older backend sent no kind for hidden tools
    expect(toolChoiceRows(null)).toEqual([]);
  });

  it('keeps a tool turned off by hand while its switch hides it', () => {
    expect(offList(status())).toEqual(['bublex_create_note', 'bublex_list_goals']);
  });

  it('sums what the choice offers', () => {
    expect(selectionSummary(toolChoiceRows(status()))).toEqual({ offered: 3, tokens: 470, off: 1, offTokens: 300, switchedOff: 2, total: 6 });
  });

  it('turns single tools and whole topics on and off, never required or switched-off ones', () => {
    expect(toggleTool(['b'], 'a', false)).toEqual(['a', 'b']);
    expect(toggleTool(['a', 'b'], 'a', true)).toEqual(['b']);
    const rows = toolChoiceRows(status());
    const notes = rows.filter((r) => r.topic === 'Notes');
    expect(topicState(notes)).toBe('some');
    expect(setTopic(['bublex_list_goals'], notes, false)).toEqual(['bublex_create_note', 'bublex_get_note', 'bublex_list_goals', 'bublex_list_notes']);
    expect(setTopic(['bublex_create_note', 'bublex_list_goals'], notes, true)).toEqual(['bublex_list_goals']);
    expect(topicState(rows.filter((r) => r.topic === 'Find and overview'))).toBe('locked'); // only a required tool
    expect(topicState(rows.filter((r) => r.topic === 'Goals'))).toBe('locked'); // switched off
    expect(setTopic([], rows, false)).not.toContain('bublex_find');
    expect(topicState(notes.map((r) => ({ ...r, state: 'on' as const })))).toBe('all');
    expect(topicState(notes.map((r) => ({ ...r, state: 'off' as const })))).toBe('none');
  });

  it('moves rows and recounts tokens after a change, before the server answers', () => {
    const next = applySelection(status(), ['bublex_list_notes', 'bublex_find']);
    expect(next.tools.map((t) => t.name)).toEqual(['bublex_find', 'bublex_create_note', 'bublex_get_note']); // required stays on
    expect(next.deselected_tools?.map((t) => t.name)).toEqual(['bublex_list_notes']);
    expect(next.tokens_offered).toBe(620);
    expect(next.tokens_deselected).toBe(150);
    expect(next.hidden_tools?.every((t) => !t.deselected)).toBe(true);
    const reset = applySelection(status(), []);
    expect(reset.deselected_tools).toEqual([]);
    expect(reset.tools.length).toBe(4);
    expect(offList(reset)).toEqual([]);
  });
});

describe('MCP presets', () => {
  const status: McpStatus = {
    running: true, name: 'bublex', version: '1', endpoint: '', transport: '', protocol_versions: [],
    tools: [
      tool('bublex_find', 'Find and overview', { required: true }),
      tool('bublex_list_notes', 'Notes', { tokens: 200 }),
      tool('bublex_create_note', 'Notes', { kind: 'write', tokens: 400 }),
      tool('bublex_delete_note', 'Notes', { kind: 'delete' }),
    ],
    deselected_tools: [],
    hidden_tools: [{ name: 'bublex_list_goals', feature: 'Goals', feature_key: 'goals', tokens: 300 }],
  };
  const presets: McpToolPreset[] = [
    { key: 'all', label: 'Everything', description: '', tools: ['bublex_find', 'bublex_list_notes', 'bublex_create_note', 'bublex_delete_note', 'bublex_list_goals'] },
    { key: 'core', label: 'Daily work', description: '', tools: ['bublex_find', 'bublex_list_notes', 'bublex_create_note'] },
    { key: 'read', label: 'Read only', description: '', tools: ['bublex_find', 'bublex_list_notes'] },
  ];

  it('knows every tool, also the hidden ones', () => {
    expect(knownTools(status)).toEqual(['bublex_create_note', 'bublex_delete_note', 'bublex_find', 'bublex_list_goals', 'bublex_list_notes']);
  });

  it('turns off everything outside a preset, hidden tools included, required tools never', () => {
    expect(presetOff(status, presets[0])).toEqual([]);
    expect(presetOff(status, presets[2])).toEqual(['bublex_create_note', 'bublex_delete_note', 'bublex_list_goals']);
    expect(presetOff(status, { ...presets[2], tools: ['bublex_list_notes'] })).not.toContain('bublex_find');
  });

  it('reads the active preset off the choice, and anything else is custom', () => {
    expect(activePreset(status, presets)).toBe('all');
    const read = applySelection(status, presetOff(status, presets[2]));
    expect(activePreset(read, presets)).toBe('read');
    const core = applySelection(status, presetOff(status, presets[1]));
    expect(activePreset(core, presets)).toBe('core');
    // one more tool turned on: Read only plus create_note is Daily work, plus delete_note is custom
    expect(activePreset(applySelection(read, toggleTool(offList(read), 'bublex_create_note', true)), presets)).toBe('core');
    expect(activePreset(applySelection(read, toggleTool(offList(read), 'bublex_delete_note', true)), presets)).toBe('custom');
    expect(activePreset(status, [])).toBe('custom');
    expect(activePreset(null, presets)).toBe('custom');
  });

  it('counts what a preset offers with the current switches', () => {
    expect(presetCost(status, presets[0])).toEqual({ tools: 4, tokens: 800 });  // the hidden Goals tool does not count
    expect(presetCost(status, presets[2])).toEqual({ tools: 2, tokens: 300 });
  });
});
