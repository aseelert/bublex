import { describe, expect, it } from 'vitest';
import { accountActivityRows } from './accountActivity';

const acc = (id: number, name: string, notes: number, acts: number, calls = 0) => ({
  account_id: id, account_name: name, total_notes: notes, customer_calls: calls, onsite_visits: 0, internal_discussions: 0,
  partner_meetings: 0, action_items: acts, total_activities: notes + acts,
});

describe('accountActivityRows', () => {
  it('leaves out accounts without activity and sorts by the chosen number', () => {
    const rows = accountActivityRows([acc(1, 'Acme', 5, 1), acc(2, 'Bluefield', 2, 9), acc(3, 'Empty', 0, 0)]);
    expect(rows.map((r) => r.name)).toEqual(['Bluefield', 'Acme']);
    expect(accountActivityRows([acc(1, 'Acme', 5, 1), acc(2, 'Bluefield', 2, 9)], 'notes').map((r) => r.name)).toEqual(['Acme', 'Bluefield']);
  });
  it('counts notes of other types as "other" so the bar adds up', () => {
    const [r] = accountActivityRows([acc(1, 'Acme', 5, 2, 3)]);
    expect(r.parts.find((p) => p.key === 'other')?.value).toBe(2);
    expect(r.parts.reduce((s, p) => s + p.value, 0)).toBe(r.total);
  });
});
