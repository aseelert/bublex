import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT, moveWidget, normalizeLayout, setWidget, sizeClass, stepWidget } from './homeLayout';

describe('homeLayout', () => {
  it('turns a broken or old saved value into a full layout', () => {
    expect(normalizeLayout(null)).toEqual(DEFAULT_LAYOUT);
    const out = normalizeLayout([{ id: 'pipeline', size: 'huge' }, { id: 'nope' }, { id: 'pipeline' }, { id: 'today', size: 'full', hidden: true }]);
    expect(out[0]).toEqual({ id: 'pipeline', size: 'small', hidden: false });
    expect(out[1]).toEqual({ id: 'today', size: 'full', hidden: true });
    expect(out).toHaveLength(DEFAULT_LAYOUT.length);
    expect(out.find((w) => w.id === 'goals')?.hidden).toBe(true); // a card added later starts hidden
  });
  it('moves, steps over hidden cards and resizes', () => {
    let l = normalizeLayout(DEFAULT_LAYOUT);
    l = moveWidget(l, 'pipeline', 0);
    expect(l[0].id).toBe('pipeline');
    l = setWidget(l, 'today', { hidden: true });
    l = stepWidget(l, 'pipeline', 1); // the next visible card is capture (today is hidden)
    expect(l.map((w) => w.id).indexOf('pipeline')).toBeGreaterThan(l.map((w) => w.id).indexOf('capture'));
    expect(sizeClass('wide')).toBe('b8');
    expect(stepWidget(l, 'goals', 1)).toBe(l); // hidden card: nothing to do
  });
});
