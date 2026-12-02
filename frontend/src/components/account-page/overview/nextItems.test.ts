import { describe, expect, it } from 'vitest';
import { localToday, nextItems } from './nextItems';

describe('nextItems', () => {
  it('keeps only today and later, soonest first, once per date and title', () => {
    const planned = [{ date: '2026-10-20', title: 'Webinar S5' }, { date: '2026-07-03', title: 'Old plan' }, { date: null, title: 'Someday' }];
    const acts = [{ id: 1, title: 'Webinar S5', due_date: '2026-10-20' }, { id: 2, title: 'Sync call', due_date: '2026-10-17' },
      { id: 3, title: 'Past call', due_date: '2026-10-02' }];
    expect(nextItems(planned, acts, '2026-10-17').map((x) => `${x.date} ${x.title}`)).toEqual(['2026-10-17 Sync call', '2026-10-20 Webinar S5']);
  });

  it('uses the local date, not UTC', () => {
    expect(localToday(new Date(2026, 9, 17, 0, 30))).toBe('2026-10-17');
    expect(localToday(new Date(2026, 9, 16, 23, 59))).toBe('2026-10-16');
  });
});
