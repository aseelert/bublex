// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  VIRTUALIZE_THRESHOLD,
  flattenGroups,
  rowOffsets,
  shouldVirtualize,
  stickyHeaderAt,
} from './listWindow';

const groups: [string, number[]][] = [
  ['North', [1, 2]],
  ['South', [3]],
  ['Empty', []],
];

describe('shouldVirtualize', () => {
  it('only windows lists from the threshold on', () => {
    expect(shouldVirtualize(VIRTUALIZE_THRESHOLD - 1)).toBe(false);
    expect(shouldVirtualize(VIRTUALIZE_THRESHOLD)).toBe(true);
    expect(shouldVirtualize(5, 5)).toBe(true);
  });
});

describe('flattenGroups', () => {
  it('emits a header per group followed by its items', () => {
    const rows = flattenGroups(groups, new Set(), n => n);
    expect(rows.map(r => r.key)).toEqual(['h:North', 'i:1', 'i:2', 'h:South', 'i:3', 'h:Empty']);
  });

  it('keeps the header of a collapsed group with the full count but drops its items', () => {
    const rows = flattenGroups(groups, new Set(['North']), n => n);
    expect(rows.map(r => r.key)).toEqual(['h:North', 'h:South', 'i:3', 'h:Empty']);
    expect(rows[0]).toMatchObject({ kind: 'header', count: 2, collapsed: true });
  });

  it('tags items with their group', () => {
    const rows = flattenGroups(groups, new Set(), n => n);
    expect(rows[3]).toMatchObject({ kind: 'header', group: 'South' });
    expect(rows[4]).toMatchObject({ kind: 'item', group: 'South', item: 3 });
  });
});

describe('rowOffsets', () => {
  it('sums mixed row heights', () => {
    const { offsets, total } = rowOffsets(4, i => (i % 2 === 0 ? 40 : 60));
    expect(offsets).toEqual([0, 40, 100, 140]);
    expect(total).toBe(200);
  });

  it('handles an empty list', () => {
    expect(rowOffsets(0, () => 10)).toEqual({ offsets: [], total: 0 });
  });
});

describe('stickyHeaderAt', () => {
  const rows = flattenGroups(groups, new Set(), n => n);
  // header 40, item 60: North@0 item@40 item@100 South@160 item@200 Empty@260
  const { offsets } = rowOffsets(rows.length, i => (rows[i].kind === 'header' ? 40 : 60));

  it('is the first header from the top of the list', () => {
    expect(stickyHeaderAt(rows, offsets, 0, 40)).toEqual({ index: 0, translateY: 0 });
  });

  it('keeps the current header while scrolling inside its group', () => {
    expect(stickyHeaderAt(rows, offsets, 90, 40)).toEqual({ index: 0, translateY: 0 });
  });

  it('is pushed out by the next header as it arrives', () => {
    expect(stickyHeaderAt(rows, offsets, 140, 40)).toEqual({ index: 0, translateY: -20 });
    expect(stickyHeaderAt(rows, offsets, 159, 40)).toEqual({ index: 0, translateY: -39 });
  });

  it('switches to the next header once it reaches the top', () => {
    expect(stickyHeaderAt(rows, offsets, 160, 40)).toEqual({ index: 3, translateY: 0 });
  });

  it('stays on the last header at the end of the list', () => {
    expect(stickyHeaderAt(rows, offsets, 10000, 40)).toEqual({ index: 5, translateY: 0 });
  });

  it('returns null without headers', () => {
    expect(stickyHeaderAt([], [], 0, 40)).toBeNull();
  });
});
