import { describe, expect, it } from 'vitest';
import { splitPrivate } from './activityUtils';
import { homeBoardColumns } from '../layouts/bubble/homeBoardColumns';
import type { ActionItem } from '../../types';

const a = (id: number, account_id: number, status: ActionItem['status'], due?: string): ActionItem =>
  ({ id, account_id, status, title: `A${id}`, due_date: due, is_archived: false } as unknown as ActionItem);

describe('private activities', () => {
  it('keeps business activities first and puts personal ones apart, order kept', () => {
    const { business, personal } = splitPrivate([a(1, 1, 'open'), a(2, 9, 'open'), a(3, 1, 'open'), a(4, 9, 'open')], (id) => id === 9);
    expect(business.map((x) => x.id)).toEqual([1, 3]);
    expect(personal.map((x) => x.id)).toEqual([2, 4]);
  });
});

describe('home board columns', () => {
  it('sorts open by due date and leaves archived out', () => {
    const items = [a(1, 1, 'open', '2026-12-09'), a(2, 1, 'open', '2026-12-05'), { ...a(3, 1, 'open', '2026-12-01'), is_archived: true }, a(4, 1, 'in_progress')];
    const cols = homeBoardColumns(items as ActionItem[]);
    expect(cols.map((c) => c.key)).toEqual(['open', 'in_progress', 'completed']);
    expect(cols[0].rows.map((x) => x.id)).toEqual([2, 1]);
    expect(cols[1].rows.map((x) => x.id)).toEqual([4]);
  });
});
