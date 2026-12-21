import { describe, expect, it } from 'vitest';
import { DEFAULT_URL, toolCountLabel, appendDictation, defaultUrlFor, expiryLabel, parseBobKeyFile, argDisplay, argsSummary, buildNameIndex, extractSources, humanKey, orderedArgs, toggleTool, localToolWarning, tokenLabel, jqLines, modelHint, nextSize, parseResult, resultHeadline, toViewNode, toolLabel, normalizeToolName } from './agentFormat';

describe('agentFormat', () => {
  it('labels known tools and falls back to a readable name', () => {
    expect(toolLabel('bublex_create_note')).toBe('Create note');
    expect(toolLabel('bublex_create_customer')).toBe('Add customer contact');
    expect(toolLabel('bublex_some_new_tool')).toBe('some new tool');
    // old saved chat history still renders
    expect(toolLabel('synaptik_create_note')).toBe('Create note');
    expect(toolLabel('synaptik_some_new_tool')).toBe('some new tool');
    expect(normalizeToolName('synaptik_find')).toBe('bublex_find');
  });
  it('summarises arguments and skips empty ones', () => {
    expect(argsSummary({ account_id: 3, title: 'Kickoff', content: '' })).toBe('account_id: 3 · title: Kickoff');
    expect(argsSummary({ text: 'x'.repeat(100) })).toContain('...');
  });
  it('cycles the sizes', () => {
    expect(nextSize('compact')).toBe('wide');
    expect(nextSize('full')).toBe('compact');
  });
  it('warns about models that cannot do tools', () => {
    expect(modelHint('gemma3:27b')).toBe('May not support tools');
    expect(modelHint('mxbai-embed-large:latest')).toBe('Embedding model, cannot chat');
    expect(modelHint('gemma4:latest')).toBeNull();
  });
  it('parses tool results and survives text and cut-off JSON', () => {
    expect(parseResult('{"a":1}')).toEqual({ a: 1 });
    expect(parseResult('Invalid arguments: x')).toBeNull();
    expect(parseResult('{"a": [1, 2')).toEqual({ a: [1, 2] });
    expect(parseResult('{"a": {"b": "long te')).toEqual({ a: { b: 'long te' } });
    expect(parseResult('{"a": 1, "b": ')).toEqual({ a: 1 });
    expect(parseResult('{"a": [{"x": 1}, {"y": 2')).toEqual({ a: [{ x: 1 }, { y: 2 }] });
    expect(parseResult('{"a":[1,2,3]}... [truncated; ask for fewer items]')).toEqual({ a: [1, 2, 3] });
    expect(parseResult(undefined)).toBeNull();
  });
  it('builds a view tree and cuts long lists', () => {
    const node = toViewNode({ a: 1, b: [1, 2], c: null });
    expect(node.type).toBe('object');
    const list = toViewNode(Array.from({ length: 100 }, (_, i) => i));
    expect(list.type === 'list' && list.items).toHaveLength(41);
    const deep = toViewNode({ a: { b: { c: { d: { e: { f: 1 } } } } } });
    expect(JSON.stringify(deep)).toContain('{\\"f\\":1}');
  });
  it('gives a one-line headline for a result', () => {
    expect(resultHeadline('{"notes":[1,2,3],"total":109}')).toBe('3 notes · total 109');
    expect(resultHeadline('{"created":true,"customer":{"id":1}}')).toBe('created');
    expect(resultHeadline('boom')).toBe('');
  });
  it('prints jq-style lines with indentation', () => {
    const text = jqLines({ a: 1, b: [{ c: 'x' }], d: {} }).map((l) => l.map((t) => t.text).join('')).join('\n');
    expect(text).toBe('{\n  "a": 1,\n  "b": [\n    {\n      "c": "x"\n    }\n  ],\n  "d": {}\n}');
  });
  it('finds source links for notes, activities, accounts and opportunities', () => {
    const links = extractSources([
      { notes: [{ id: 136, account_id: 2, title: 'Data Quality', meeting_type: 'customer' }] },
      { items: [{ id: 9, account_id: 2, title: 'Send recording', status: 'open', due_date: '2026-12-03' }] },
      { accounts: [{ id: 2, name: 'HARBOR INSURANCE', region: 'DE' }] },
      { opportunities: [{ id: 8, title: 'MDOCore', stage: 'closed' }] },
    ]);
    expect(links.map((l) => l.href)).toEqual(['/?account=2&note=136', '/activity?edit=9', '/opportunities/8', '/accounts/2']);
    expect(extractSources([{ notes: [{ id: 1, title: 'x', meeting_type: 'a' }] }])).toEqual([]); // no account known: no broken link
    // the common list envelope {items, entity}: rows keep the hint of their entity
    const listed = extractSources([{ entity: 'notes', items: [{ id: 5, account_id: 3, title: 'Kickoff', updated_at: '2026-12-01' }] }]);
    expect(listed.map((l) => l.href)).toEqual(['/?account=3&note=5']);
  });
  it('limits the tool selection', () => {
    expect(toggleTool(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleTool(['a', 'b'], 'a')).toEqual(['b']);
    const full = Array.from({ length: 25 }, (_, i) => `t${i}`);
    expect(toggleTool(full, 'extra')).toBe(full);
    expect(toggleTool(full, 't3')).toHaveLength(24);
    expect(toggleTool(full, 'extra', null)).toHaveLength(26); // no limit for Claude, ChatGPT and Bob
    expect(toolCountLabel(25, 111)).toBe('25 of 111 tools');
    expect(toolCountLabel(111, 111)).toBe('all 111 tools');
  });
  it('warns, without limiting, when the local model gets many tools', () => {
    expect(localToolWarning(9078, 12000)).toBeNull(); // Daily work: no warning
    expect(localToolWarning(27000, null)).toBeNull(); // Claude, ChatGPT and Bob
    expect(localToolWarning(26932, 12000)).toContain('about 27k tokens');
    expect(tokenLabel(800)).toBe('~800 tokens');
    expect(tokenLabel(9078)).toBe('~9k tokens');
  });
  it('names ids in a confirmation from earlier tool results', () => {
    const names = buildNameIndex([
      { accounts: [{ id: 2, name: 'HARBOR INSURANCE' }] },
      { team: [{ id: 4, name: 'Dana Whitfield' }], customers: [{ id: 25, name: 'Marcus Lee' }] },
      { notes: [{ id: 9, account_id: 3, account_name: 'BLUEFIELD ENERGY', title: 'Sizing' }] },
    ]);
    expect(argDisplay('account_id', 2, names)).toBe('HARBOR INSURANCE (#2)');
    expect(argDisplay('assigned_person_ids', 4, names)).toBe('Dana Whitfield (#4)');
    expect(argDisplay('customer_ids', 25, names)).toBe('Marcus Lee (#25)');
    expect(argDisplay('account_id', 3, names)).toBe('BLUEFIELD ENERGY (#3)');
    expect(argDisplay('account_id', 99, names)).toBe('#99');
    expect(argDisplay('title', 'x', names)).toBe('x');
    expect(argDisplay('is_sensitive', true, names)).toBe('yes');
  });
  it('orders and humanises arguments', () => {
    expect(humanKey('assigned_person_ids')).toBe('Assigned colleagues');
    expect(humanKey('some_new_field')).toBe('Some new field');
    expect(orderedArgs({ content: 'long', zeta: 1, title: 'T', account_id: 2, empty: '', none: null, list: [] }).map(([k]) => k)).toEqual(['title', 'account_id', 'zeta', 'content']);
  });
  it('adds dictated text to the input without doubling spaces', () => {
    expect(appendDictation('', ' hello ')).toBe('hello');
    expect(appendDictation('Create a note', 'for ACME')).toBe('Create a note for ACME');
    expect(appendDictation('Create a note ', 'for ACME')).toBe('Create a note for ACME');
    expect(appendDictation('keep', '   ')).toBe('keep');
  });
  it('uses the default API URLs for Claude and OpenAI-compatible providers', () => {
    expect(DEFAULT_URL.anthropic).toBe('https://api.anthropic.com');
    expect(DEFAULT_URL.openai).toBe('https://api.openai.com/v1');
    expect(defaultUrlFor('openai', '')).toBe('https://api.openai.com/v1');
    expect(defaultUrlFor('anthropic', 'https://x')).toBe('https://api.anthropic.com');
    expect(defaultUrlFor('bob', 'https://x')).toBe('');
  });
  it('reads the Bob key file and refuses anything else', () => {
    const file = JSON.stringify({ name: 'inference-ki-bublex', createdAt: '2026-11-01', apikey: 'k'.repeat(40), expiresAt: '2027-02-05T23:00:00Z' });
    expect(parseBobKeyFile(file)).toEqual({ apikey: 'k'.repeat(40), expiresAt: '2027-02-05T23:00:00Z', name: 'inference-ki-bublex' });
    expect(parseBobKeyFile('{"apikey":"short"}')).toBeNull();
    expect(parseBobKeyFile('not json')).toBeNull();
    expect(parseBobKeyFile('{"other":1}')).toBeNull();
  });
  it('words the key expiry', () => {
    expect(expiryLabel(null, null)).toBe('');
    expect(expiryLabel('2027-02-05T23:00:00Z', 73)).toMatch(/\(73 days\)/);
    expect(expiryLabel('2027-02-05T23:00:00Z', 1)).toMatch(/\(1 day\)/);
    expect(expiryLabel('2020-01-01T00:00:00Z', -5)).toMatch(/^expired /);
  });
});
