import { describe, expect, it } from 'vitest';
import { buildMatrix, formatDateDe, isRecent, levelFor, levelStart, tooltipText } from './heatmap';
import type { ProductHeatmap } from '../../services/api/product-heatmap.api';

const data: ProductHeatmap = {
  products: [
    { name: 'Confluent', is_competitor: false, total_notes: 9, accounts: 2 },
    { name: 'Orbit2', is_competitor: false, total_notes: 1, accounts: 1 },
  ],
  accounts: [
    { id: 1, name: 'Bluefield Energy', clusters: ['Rhein'], total: 8 },
    { id: 2, name: 'Beta', clusters: ['Rhein'], total: 2 },
    { id: 3, name: 'Gamma', clusters: ['Elbe'], total: 1 },
  ],
  cells: [
    { account_id: 1, product: 'Confluent', notes: 8, last_mention: '2026-11-27', recent: 2 },
    { account_id: 2, product: 'Orbit2', notes: 1, last_mention: '2026-01-02', recent: 0 },
    { account_id: 3, product: 'Confluent', notes: 1, last_mention: '2026-02-02', recent: 0 },
  ],
  period: { days: null, from: null, to: '2026-12-01' },
};

describe('heatmap scale', () => {
  it('maps counts to 1..5 and keeps one note visible', () => {
    expect(levelFor(0, 40)).toBe(0);
    expect(levelFor(1, 40)).toBe(1);
    expect(levelFor(40, 40)).toBe(5);
    expect(levelFor(10, 40)).toBe(3);
    expect(levelStart(5, 40)).toBeGreaterThan(levelStart(2, 40));
  });
  it('flags a mention in the last 30 days', () => {
    expect(isRecent('2026-11-27', new Date(2026, 11, 1))).toBe(true);
    expect(isRecent('2026-10-01', new Date(2026, 11, 1))).toBe(false);
    expect(isRecent(null, new Date())).toBe(false);
  });
});

describe('buildMatrix', () => {
  it('totals columns and finds the maximum', () => {
    const m = buildMatrix(data);
    expect(m.max).toBe(8);
    expect(m.columnTotals).toEqual({ Confluent: 9, Orbit2: 1 });
    expect(m.cell(1, 'Confluent')?.notes).toBe(8);
  });
  it('finds white space only inside a shared cluster', () => {
    const m = buildMatrix(data);
    expect(m.whiteSpace(2, 'Confluent')).toBe(true); // Bluefield Energy in the same cluster talks about it
    expect(m.whiteSpace(1, 'Orbit2')).toBe(true);
    expect(m.whiteSpace(3, 'Orbit2')).toBe(false); // Gamma's cluster has no Orbit2
    expect(m.whiteSpace(1, 'Confluent')).toBe(false); // already mentioned
  });
  it('searches accounts and products', () => {
    expect(buildMatrix(data, 'bluefield energy').rows.map((r) => r.id)).toEqual([1]);
    const byProduct = buildMatrix(data, 'orbit2');
    expect(byProduct.columns).toEqual(['Orbit2']);
    expect(byProduct.rows.map((r) => r.id)).toEqual([2]);
  });
});

describe('text', () => {
  it('formats German dates and tooltips', () => {
    expect(formatDateDe('2026-11-27')).toBe('27.11.2026');
    expect(tooltipText('BLUEFIELD ENERGY', 'Confluent', data.cells[0], false)).toBe('BLUEFIELD ENERGY · Confluent: 8 notes, last 27.11.2026');
    expect(tooltipText('BLUEFIELD ENERGY', 'Orbit2', undefined, false)).toContain('no mention');
  });
});
