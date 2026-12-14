import { describe, expect, it } from 'vitest';
import { normalizeDock, orderDock, stepDock, toggleDock, visibleDock } from './dockLayout';

const items = ['/home', '/', '/today', '/goals'].map((to) => ({ to }));

describe('dockLayout', () => {
  it('keeps the standard order until something is moved', () => {
    expect(orderDock(items, normalizeDock(null)).map((i) => i.to)).toEqual(['/home', '/', '/today', '/goals']);
  });
  it('moves, hides and never hides Home', () => {
    let l = normalizeDock({ order: [], hidden: ['/home'] });
    expect(l.hidden).toEqual([]);
    l = stepDock(orderDock(items, l).map((i) => i.to), l, '/goals', -1);
    expect(orderDock(items, l).map((i) => i.to)).toEqual(['/home', '/', '/goals', '/today']);
    l = toggleDock(l, '/today');
    expect(visibleDock(items, l).map((i) => i.to)).toEqual(['/home', '/', '/goals']);
    expect(toggleDock(l, '/home')).toBe(l);
  });
});
