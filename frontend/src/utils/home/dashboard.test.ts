import { describe, expect, it } from 'vitest';
import { addCard, applyPositions, defaultDashboard, duplicateCard, filterSummary, normalizeDashboard, removeCard, setSettings } from './dashboard';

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
