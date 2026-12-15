import { describe, expect, it } from 'vitest';
import {
  ACCENTS, CARDS, SIZE_PRESETS, TEMPLATES, accentColor, addCard, applyPositions, applyTemplate, cardGroups, defaultDashboard, duplicateCard,
  filterCards, filterSummary, normalizeDashboard, removeCard, resetCard, resolveOverlaps, restoreCard, setFree, setSettings, setSize,
} from './dashboard';

describe('dashboard', () => {
  it('starts with the standard cards and survives broken values', () => {
    expect(defaultDashboard().cards.map((c) => c.type)).toEqual(['today', 'capture', 'ask', 'accounts', 'recent', 'activities', 'pipeline']);
    expect(normalizeDashboard(null).cards).toHaveLength(7);
    const d = normalizeDashboard({ version: 2, cards: [{ i: 'a', type: 'nope' }, { i: 'b', type: 'kpis', x: 20, w: 99, h: 0, settings: { metrics: ['open'] } }] });
    expect(d.cards).toHaveLength(1);
    expect(d.cards[0]).toMatchObject({ i: 'b', x: 0, w: 12, h: 2 });
    expect(d.cards[0].settings.metrics).toEqual(['open']);
    expect(d.cards[0].settings.design).toBe('card'); // defaults filled in
  });
  it('reads the older list form in rows and drops hidden cards', () => {
    const d = normalizeDashboard([{ id: 'today', size: 'wide' }, { id: 'pipeline', size: 'small' }, { id: 'goals', size: 'small', hidden: true }, { id: 'capture', size: 'medium' }]);
    expect(d.cards.map((c) => [c.type, c.x, c.y, c.w])).toEqual([['today', 0, 0, 8], ['pipeline', 8, 0, 4], ['capture', 0, 8, 6]]);
  });
  it('adds several cards of one type, duplicates with settings, removes, moves', () => {
    let d = addCard(defaultDashboard(), 'overdue');
    d = addCard(d, 'overdue');
    const ids = d.cards.filter((c) => c.type === 'overdue').map((c) => c.i);
    expect(new Set(ids).size).toBe(2);
    d = setSettings(d, ids[0], { account: '7' });
    d = duplicateCard(d, ids[0]);
    expect(d.cards.filter((c) => c.type === 'overdue')).toHaveLength(3);
    expect(d.cards[d.cards.length - 1].settings.account).toBe('7');
    d = removeCard(d, ids[1]);
    expect(d.cards.some((c) => c.i === ids[1])).toBe(false);
    d = applyPositions(d, [{ i: 'today', x: 4, y: 2, w: 5, h: 3 }]);
    expect(d.cards.find((c) => c.i === 'today')).toMatchObject({ x: 4, y: 2, w: 5, h: 3 });
  });
  it('says which filters are on', () => {
    const d = setSettings(addCard(defaultDashboard(), 'recentNotes'), 'recentNotes', { account: '3', meeting: 'partner' });
    expect(filterSummary(d.cards.find((c) => c.i === 'recentNotes')!, () => 'Acme Retail')).toBe('Acme Retail · Partner');
  });
});

describe('free places', () => {
  it('puts a new card into the first gap instead of always at the bottom', async () => {
    const { freeSpot } = await import('./dashboard');
    const cards = [{ i: 'a', type: 'today', x: 0, y: 0, w: 6, h: 4, settings: {} }] as never[];
    expect(freeSpot(cards, 4, 4)).toEqual({ x: 6, y: 0 });
    expect(freeSpot(cards, 8, 2)).toEqual({ x: 0, y: 4 });
  });
});

describe('edit dashboard helpers', () => {
  it('keeps old boards working and remembers the free placement', () => {
    const old = { version: 2, cards: [{ i: 'today', type: 'today', x: 0, y: 0, w: 3, h: 6, settings: {} }] };
    expect(normalizeDashboard(old).free).toBeUndefined();
    expect(normalizeDashboard({ ...old, free: true }).free).toBe(true);
    expect(normalizeDashboard({ ...old, free: 'yes' }).free).toBeUndefined();
    expect(setFree(setFree(defaultDashboard(), true), false).free).toBeUndefined();
  });
  it('sets a size preset within the minimum and the right edge', () => {
    const full = SIZE_PRESETS.find((p) => p.id === 'full')!;
    let d = setSize(defaultDashboard(), 'recent', full.w, full.h);
    expect(d.cards.find((c) => c.i === 'recent')).toMatchObject({ x: 0, w: 12, h: 8 });
    d = setSize(d, 'today', 1, 1);
    expect(d.cards.find((c) => c.i === 'today')).toMatchObject({ w: 2, h: 4 });
  });
  it('pushes overlapping cards down in free mode', () => {
    const d = setFree(defaultDashboard(), true);
    const next = setSize(d, 'today', 12, 6);
    const cards = next.cards;
    for (const a of cards) for (const b of cards) {
      if (a.i !== b.i) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false);
    }
    expect(resolveOverlaps(defaultDashboard().cards).map((c) => c.y)).toEqual(defaultDashboard().cards.map((c) => c.y));
  });
  it('resets one card and restores a removed one', () => {
    let d = setSettings(defaultDashboard(), 'accounts', { view: 'list', accent: 'rose', title: 'X' });
    expect(accentColor(d.cards.find((c) => c.i === 'accounts')!)).toBe(ACCENTS[4].color);
    d = resetCard(d, 'accounts');
    expect(d.cards.find((c) => c.i === 'accounts')!.settings).toMatchObject({ view: 'bubbles' });
    expect(d.cards.find((c) => c.i === 'accounts')!.settings.accent).toBeUndefined();
    const gone = d.cards[3];
    const removed = removeCard(d, gone.i);
    const back = restoreCard(removed, gone, 3);
    expect(back.cards[3]).toMatchObject({ i: gone.i, x: gone.x, y: gone.y });
    expect(restoreCard(back, gone, 0).cards).toHaveLength(back.cards.length);
  });
  it('templates use real card types and never overlap', () => {
    for (const t of TEMPLATES) {
      const d = applyTemplate(setFree(defaultDashboard(), true), t.id);
      expect(d.free).toBe(true);
      expect(d.cards.length).toBeGreaterThan(0);
      expect(new Set(d.cards.map((c) => c.i)).size).toBe(d.cards.length);
      for (const c of d.cards) {
        expect(CARDS.some((m) => m.type === c.type)).toBe(true);
        expect(c.x + c.w).toBeLessThanOrEqual(12);
      }
      expect(resolveOverlaps(d.cards).map((c) => c.y)).toEqual(d.cards.map((c) => c.y));
    }
    expect(applyTemplate(defaultDashboard(), 'standard').cards).toHaveLength(7);
  });
  it('searches the gallery by words and group', () => {
    expect(filterCards('', null)).toHaveLength(CARDS.length);
    expect(filterCards('overdue', null).map((c) => c.type)).toContain('overdue');
    expect(filterCards('', 'Sales').every((c) => c.group === 'Sales')).toBe(true);
    expect(filterCards('zzzz', null)).toHaveLength(0);
    expect(cardGroups()).toContain('Day');
  });
});
