import { describe, expect, it } from 'vitest';
import type { HistoryEvent } from '../../services/api/history.api';
import { changeLines, fieldLabel, formatValue, headline } from './historyFormat';

const event = (patch: Partial<HistoryEvent>): HistoryEvent => ({
  id: 1, entity_type: 'opportunity', entity_id: 5, account_id: 2, label: 'Renewal', action: 'update',
  changed_fields: null, source: 'ui', created_at: '2026-12-08T10:00:00', ...patch,
});

describe('historyFormat', () => {
  it('names fields and falls back to a readable label', () => {
    expect(fieldLabel('stage')).toBe('Stage');
    expect(fieldLabel('health_note')).toBe('Health note');
  });
  it('shows empty values, dates and long text briefly', () => {
    expect(formatValue(null)).toBe('empty');
    expect(formatValue('')).toBe('empty');
    expect(formatValue('2026-12-31')).toBe('31.12.2026');
    expect(formatValue(true)).toBe('yes');
    expect(formatValue('x'.repeat(60))).toHaveLength(41);
  });
  it('writes one line per changed field', () => {
    const lines = changeLines(event({ changed_fields: { stage: ['qualify', 'propose'], amount: [null, 5000] } }));
    expect(lines).toEqual(['Stage: qualify → propose', 'Amount: empty → 5000']);
    expect(changeLines(event({}))).toEqual([]);
  });
  it('builds a headline with the source', () => {
    expect(headline(event({ action: 'archive', source: 'mcp' }))).toBe('Archived · MCP');
    expect(headline(event({ action: 'create', source: 'assistant' }))).toBe('Created · Assistant');
  });
});
