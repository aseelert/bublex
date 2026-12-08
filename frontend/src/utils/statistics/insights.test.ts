import { describe, expect, it } from 'vitest';
import { deltaText, formatDays, ganttLayout, heatLevel, monthMarks, smoothPath, STATE_META } from './insights';

describe('heatLevel', () => {
  it('is 0 for nothing and 1..5 otherwise', () => {
    expect(heatLevel(0, 10)).toBe(0);
    expect(heatLevel(1, 100)).toBe(1);
    expect(heatLevel(10, 10)).toBe(5);
    expect(heatLevel(5, 10)).toBe(3);
    expect(heatLevel(3, 0)).toBe(0);
  });
});

describe('smoothPath', () => {
  it('draws one curve through connected points', () => {
    const d = smoothPath([[0, 10], [10, 0], [20, 10]]);
    expect(d.startsWith('M0.0,10.0')).toBe(true);
    expect((d.match(/C/g) ?? []).length).toBe(2);
  });
  it('breaks the line at a gap', () => {
    const d = smoothPath([[0, 1], [10, 2], null, [30, 3], [40, 4]]);
    expect((d.match(/M/g) ?? []).length).toBe(2);
  });
  it('keeps a single point as a move only', () => {
    expect(smoothPath([[5, 5]])).toBe('M5.0,5.0');
    expect(smoothPath([])).toBe('');
  });
});

describe('formatDays and deltaText', () => {
  it('reads naturally', () => {
    expect(formatDays(null)).toBe('n/a');
    expect(formatDays(0.4)).toBe('under a day');
    expect(formatDays(1)).toBe('1 day');
    expect(formatDays(6.04)).toBe('6 days');
    expect(formatDays(2.46)).toBe('2.5 days');
    expect(formatDays(31.6)).toBe('32 days');
  });
  it('shows new instead of a percentage from zero', () => {
    expect(deltaText(4, 0)).toBe('new');
    expect(deltaText(5, 2)).toBe('+3');
    expect(deltaText(1, 4)).toBe('-3');
    expect(deltaText(0, 0)).toBe('0');
  });
  it('has a label for every state', () => {
    for (const s of ['new', 'rising', 'steady', 'cooling', 'quiet'] as const) expect(STATE_META[s].label).toBeTruthy();
  });
});

describe('ganttLayout', () => {
  const rows = [
    { created: '2026-11-01', due: '2026-11-20', completed: null },
    { created: '2026-11-10', due: null, completed: '2026-11-15' },
    { created: '2026-12-01', due: '2026-12-20', completed: null },
  ];
  const g = ganttLayout(rows, '2026-12-08');
  it('puts all bars inside the track and today inside too', () => {
    for (const b of g.bars) {
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.left + b.width).toBeLessThanOrEqual(100.0001);
    }
    expect(g.today).toBeGreaterThan(0);
    expect(g.today).toBeLessThan(100);
  });
  it('orders time left to right', () => {
    expect(g.bars[0].left).toBeLessThan(g.bars[1].left);
    expect(g.bars[1].left).toBeLessThan(g.bars[2].left);
  });
  it('marks the overdue part of an open item only', () => {
    expect(g.bars[0].lateFrom).not.toBeNull();
    expect(g.bars[1].lateFrom).toBeNull();
    expect(g.bars[2].lateFrom).toBeNull(); // due in the future
    expect(g.bars[2].due).toBeGreaterThan(g.today);
  });
  it('gives five axis ticks and survives no rows', () => {
    expect(g.ticks).toHaveLength(5);
    const empty = ganttLayout([], '2026-12-08');
    expect(empty.bars).toEqual([]);
  });
});

describe('monthMarks', () => {
  it('labels each month once, at its first week column', () => {
    const days = Array.from({ length: 120 }, (_, i) => ({ date: new Date(Date.UTC(2026, 8, 1) + i * 86400000).toISOString().slice(0, 10) }));
    const marks = monthMarks(days);
    expect(marks.map((m) => m.label)).toEqual(['Sep', 'Oct', 'Nov', 'Dec']);
    expect(marks[0].col).toBe(0);
  });
});
