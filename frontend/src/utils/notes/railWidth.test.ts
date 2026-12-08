// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RAIL_DEFAULT, RAIL_MAX, RAIL_MIN, RAIL_WIDTH_KEY, clampRailWidth, readRailWidth, writeRailWidth } from './railWidth';

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe('insights rail width', () => {
  it('clamps to the allowed range', () => {
    expect(clampRailWidth(10)).toBe(RAIL_MIN);
    expect(clampRailWidth(9999)).toBe(RAIL_MAX);
    expect(clampRailWidth(NaN)).toBe(RAIL_DEFAULT);
  });
  it('round-trips through a versioned key', () => {
    const s = store();
    expect(readRailWidth(s)).toBe(RAIL_DEFAULT);
    writeRailWidth(s, 400);
    expect(JSON.parse(s.m.get(RAIL_WIDTH_KEY) as string)).toEqual({ v: 1, width: 400 });
    expect(readRailWidth(s)).toBe(400);
  });
  it('ignores damaged or foreign-version data', () => {
    const s = store();
    s.setItem(RAIL_WIDTH_KEY, '{not json');
    expect(readRailWidth(s)).toBe(RAIL_DEFAULT);
    s.setItem(RAIL_WIDTH_KEY, JSON.stringify({ v: 2, width: 400 }));
    expect(readRailWidth(s)).toBe(RAIL_DEFAULT);
    expect(readRailWidth(null)).toBe(RAIL_DEFAULT);
  });
});
