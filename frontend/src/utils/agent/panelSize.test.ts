import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetMemoryForTests } from '../storage';
import {
  ACCOUNT_PANEL_SIZE_KEY, EDGE_MARGIN, KEY_STEP, KEY_STEP_BIG, PANEL_MIN_H, PANEL_MIN_W, PANEL_SIZE_KEY,
  clampPanelHeight, clampPanelWidth, keyResize, loadPanelSize, maxPanelHeight, maxPanelWidth, parsePanelSize, savePanelSize,
} from './panelSize';

describe('panel width', () => {
  it('allows at most 70 % of the window', () => {
    expect(maxPanelWidth(1600)).toBe(1120);
    expect(maxPanelWidth(1280)).toBe(896);
  });
  it('leaves room for the dock with labels (176 px)', () => {
    // 70 % of 1000 = 700, 1000 - 176 - 40 = 784
    expect(maxPanelWidth(1000, 176)).toBe(700);
    // 70 % of 800 = 560, 800 - 176 - 40 = 584
    expect(maxPanelWidth(800, 176)).toBe(560);
    expect(maxPanelWidth(600, 176)).toBe(384);
  });
  it('never reaches under the dock on a narrow window', () => {
    // 70 % of 360 = 252, the window minus dock and margins = 244: both under the minimum
    expect(maxPanelWidth(360)).toBe(PANEL_MIN_W);
  });
  it('keeps a width inside min and max', () => {
    expect(clampPanelWidth(500, 1600)).toBe(500);
    expect(clampPanelWidth(100, 1600)).toBe(PANEL_MIN_W);
    expect(clampPanelWidth(5000, 1280)).toBe(896);
  });
  it('pulls a width saved on a big screen back in on a smaller one', () => {
    expect(clampPanelWidth(1100, 1600)).toBe(1100);
    expect(clampPanelWidth(1100, 1280)).toBe(896);
  });
});

describe('panel height', () => {
  it('opening upwards: the room above the fixed bottom edge', () => {
    // button 20 px from the bottom, panel 68 px above it: bottom edge at 900 - 88 = 812
    expect(maxPanelHeight(900, 'up', 812)).toBe(812 - EDGE_MARGIN);
  });
  it('opening downwards: the room below the fixed top edge, minus the service chip', () => {
    expect(maxPanelHeight(900, 'down', 100)).toBe(900 - 100 - EDGE_MARGIN);
    expect(maxPanelHeight(900, 'down', 100, 56)).toBe(900 - 100 - EDGE_MARGIN - 56);
  });
  it('never offers less than the minimum', () => {
    expect(maxPanelHeight(300, 'up', 100)).toBe(PANEL_MIN_H);
  });
  it('clamps a height', () => {
    expect(clampPanelHeight(500, 700)).toBe(500);
    expect(clampPanelHeight(50, 700)).toBe(PANEL_MIN_H);
    expect(clampPanelHeight(900, 700)).toBe(700);
  });
});

// Node 26 ships its own (disabled) localStorage that hides jsdom's: use a plain in-memory Storage.
class FakeStorage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}

describe('stored size', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', new FakeStorage());
    _resetMemoryForTests();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is empty on a fresh profile', () => {
    expect(loadPanelSize(PANEL_SIZE_KEY)).toEqual({});
  });
  it('round-trips and keeps My AI Bubbler and the Account Bubbler apart', () => {
    savePanelSize(PANEL_SIZE_KEY, { w: 520, h: 640 });
    savePanelSize(ACCOUNT_PANEL_SIZE_KEY, { w: 450 });
    expect(loadPanelSize(PANEL_SIZE_KEY)).toEqual({ w: 520, h: 640 });
    expect(loadPanelSize(ACCOUNT_PANEL_SIZE_KEY)).toEqual({ w: 450 });
  });
  it('removes the key when the size is back to the preset', () => {
    savePanelSize(PANEL_SIZE_KEY, { w: 520 });
    savePanelSize(PANEL_SIZE_KEY, {});
    expect(localStorage.getItem(PANEL_SIZE_KEY)).toBeNull();
  });
  it.each([
    ['broken JSON', '{"w":'],
    ['a plain number', '520'],
    ['a list', '[520,640]'],
    ['text values', '{"w":"wide","h":"600px"}'],
    ['nonsense numbers', '{"w":-5,"h":1e9}'],
  ])('falls back to the preset for %s', (_label, raw) => {
    localStorage.setItem(PANEL_SIZE_KEY, raw);
    expect(loadPanelSize(PANEL_SIZE_KEY)).toEqual({});
  });
  it('keeps the good half of a half-broken value', () => {
    expect(parsePanelSize({ w: 480.4, h: 'tall' })).toEqual({ w: 480 });
  });
});

describe('keyResize', () => {
  it('grows and shrinks in steps, more with Shift', () => {
    expect(keyResize('ArrowLeft', false, 400, 320, 900, 'ArrowLeft', 'ArrowRight')).toBe(400 + KEY_STEP);
    expect(keyResize('ArrowRight', false, 400, 320, 900, 'ArrowLeft', 'ArrowRight')).toBe(400 - KEY_STEP);
    expect(keyResize('ArrowLeft', true, 400, 320, 900, 'ArrowLeft', 'ArrowRight')).toBe(400 + KEY_STEP_BIG);
  });
  it('stops at the limits and jumps with Home and End', () => {
    expect(keyResize('ArrowRight', false, 325, 320, 900, 'ArrowLeft', 'ArrowRight')).toBe(320);
    expect(keyResize('ArrowLeft', false, 895, 320, 900, 'ArrowLeft', 'ArrowRight')).toBe(900);
    expect(keyResize('Home', false, 600, 320, 900, 'ArrowLeft', 'ArrowRight')).toBe(320);
    expect(keyResize('End', false, 600, 320, 900, 'ArrowLeft', 'ArrowRight')).toBe(900);
  });
  it('ignores other keys', () => {
    expect(keyResize('Enter', false, 600, 320, 900, 'ArrowUp', 'ArrowDown')).toBeNull();
  });
});
