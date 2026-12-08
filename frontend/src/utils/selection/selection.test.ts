import { describe, expect, it } from 'vitest';
import {
  BULK_MAX, allInViewSelected, click, countLabel, emptySelection, isTypingTarget, prune, resultMessage, selectRange, toggle, toggleAllInView,
} from './selection';

const order = [10, 20, 30, 40, 50];

describe('selection', () => {
  it('toggles one id and remembers the anchor', () => {
    const a = toggle(emptySelection, 20);
    expect(a).toEqual({ ids: [20], anchor: 20 });
    expect(toggle(a, 20)).toEqual({ ids: [], anchor: 20 });
  });

  it('selects a range with shift, in either direction, keeping earlier picks', () => {
    const s = toggle(toggle(emptySelection, 10), 20);
    expect(selectRange(s, 40, order).ids.sort()).toEqual([10, 20, 30, 40]);
    const up = selectRange(toggle(emptySelection, 50), 30, order);
    expect(up.ids.sort()).toEqual([30, 40, 50]);
  });

  it('shift without a visible anchor acts like a click', () => {
    expect(selectRange({ ids: [], anchor: 999 }, 30, order).ids).toEqual([30]);
    expect(click(emptySelection, 30, order, { shift: true }).ids).toEqual([30]);
    expect(click(emptySelection, 30, order, {}).ids).toEqual([30]);
  });

  it('keeps rows that are scrolled out of the shown order', () => {
    const s = { ids: [10, 999], anchor: 10 };
    expect(selectRange(s, 30, order).ids.sort((x, y) => x - y)).toEqual([10, 20, 30, 999]);
  });

  it('select all in view toggles only the shown rows', () => {
    const s = { ids: [999], anchor: null };
    const all = toggleAllInView(s, order);
    expect(allInViewSelected(all, order)).toBe(true);
    expect(all.ids).toContain(999);
    expect(toggleAllInView(all, order).ids).toEqual([999]);
    expect(allInViewSelected(emptySelection, [])).toBe(false);
  });

  it('prunes ids that no longer exist', () => {
    const s = { ids: [1, 2, 3], anchor: 2 };
    expect(prune(s, [1, 3])).toEqual({ ids: [1, 3], anchor: null });
    expect(prune(s, [1, 2, 3])).toBe(s);
  });

  it('knows typing targets and builds labels', () => {
    expect(isTypingTarget(document.createElement('input'))).toBe(true);
    expect(isTypingTarget(document.createElement('div'))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    expect(countLabel(3)).toBe('3 selected');
    expect(countLabel(BULK_MAX + 1)).toContain('max 200');
    expect(resultMessage('note', 'Archived', { ok: 1, failed: 0 })).toBe('Archived 1 note.');
    expect(resultMessage('note', 'Archived', { ok: 2, failed: 1 })).toBe('Archived 2 notes, 1 failed.');
  });
});
