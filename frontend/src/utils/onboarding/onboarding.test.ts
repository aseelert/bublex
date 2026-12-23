// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildChecklist, emptyState, progress, readState, shouldShowChecklist, writeState, ONBOARDING_KEY } from './checklist';
import { isFreshProfile, VISITED_KEY } from './firstRun';
import { DOCK_LABELS_KEY, readDockPref, resolveDockLabels } from './dockLabels';

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const input = (extra = {}) => ({ accounts: 0, notes: 0, aiConnected: null, aiModels: 0, exampleAvailable: true, state: emptyState(), ...extra });

describe('checklist', () => {
  it('starts with nothing done and offers the Example step only when available', () => {
    const steps = buildChecklist(input());
    expect(progress(steps)).toEqual({ done: 0, total: 5 });
    expect(buildChecklist(input({ exampleAvailable: false })).some((s) => s.id === 'example')).toBe(false);
  });
  it('ticks account, note and AI from real data', () => {
    const steps = buildChecklist(input({ accounts: 2, notes: 1, aiConnected: true, aiModels: 3 }));
    expect(steps.filter((s) => s.done).map((s) => s.id)).toEqual(['account', 'note', 'ai']);
  });
  it('AI needs Ollama reachable AND a model, and says what is missing', () => {
    const noModels = buildChecklist(input({ aiConnected: true, aiModels: 0 })).find((s) => s.id === 'ai')!;
    expect(noModels.done).toBe(false);
    expect(noModels.hint).toMatch(/no models/);
    const other = buildChecklist(input({ aiConnected: true, aiModels: 2, aiMissingModel: 'llama3.2' })).find((s) => s.id === 'ai')!;
    expect(other.done).toBe(false);
    expect(other.hint).toContain('llama3.2');
    expect(buildChecklist(input({ aiConnected: false })).find((s) => s.id === 'ai')!.hint).toMatch(/not reachable/);
    const off = buildChecklist(input({ aiConnected: false, aiOff: true })).find((s) => s.id === 'ai')!;
    expect(off.hint).toMatch(/switched off/);
    expect(off.to).toBe('/settings?section=ai&anchor=ai-switches');
  });
  it('MCP is ticked by hand', () => {
    const steps = buildChecklist(input({ state: { dismissed: false, manual: ['mcp'] } }));
    expect(steps.find((s) => s.id === 'mcp')!.done).toBe(true);
  });
  it('hides when dismissed or finished', () => {
    const steps = buildChecklist(input());
    expect(shouldShowChecklist(steps, emptyState())).toBe(true);
    expect(shouldShowChecklist(steps, { dismissed: true, manual: [] })).toBe(false);
    const all = buildChecklist(input({ accounts: 1, notes: 1, aiConnected: true, aiModels: 1, exampleAvailable: false, state: { dismissed: false, manual: ['mcp'] } }));
    expect(shouldShowChecklist(all, emptyState())).toBe(false);
  });
  it('persists and survives broken storage', () => {
    const s = mem();
    writeState({ dismissed: true, manual: ['mcp'] }, s);
    expect(readState(s)).toEqual({ dismissed: true, manual: ['mcp'] });
    expect(readState(mem({ [ONBOARDING_KEY]: '{oops' }))).toEqual(emptyState());
  });
});

describe('fresh profile', () => {
  it('is fresh with empty storage, not after a visit or with saved history', () => {
    expect(isFreshProfile(mem())).toBe(true);
    expect(isFreshProfile(mem({ [VISITED_KEY]: '1' }))).toBe(false);
    expect(isFreshProfile(mem({ accountFilters: '{}' }))).toBe(false);
    expect(isFreshProfile(mem(), mem({ bxPageTabs: '[]' }))).toBe(false); // open pages live in sessionStorage
  });
});

describe('dock labels', () => {
  it('follows the user choice, else the width', () => {
    expect(resolveDockLabels(null, 1599)).toBe(false);
    expect(resolveDockLabels(null, 1600)).toBe(true);
    expect(resolveDockLabels('off', 2000)).toBe(false);
    expect(resolveDockLabels('on', 1000)).toBe(true);
  });
  it('reads only valid saved values', () => {
    expect(readDockPref(mem({ [DOCK_LABELS_KEY]: 'on' }))).toBe('on');
    expect(readDockPref(mem({ [DOCK_LABELS_KEY]: 'x' }))).toBeNull();
  });
});
