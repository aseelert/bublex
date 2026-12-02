import { describe, expect, it } from 'vitest';
import { filterPickItems } from './BubblePicker';

const items = [
  { id: 1, label: 'MDOCore Deal Won und nächste Schritte', hint: '12.11.2026' },
  { id: 2, label: 'Sizing für T-Shirts Intelligence Suite' },
  { id: 3, label: 'Hackathon / MVP', hint: 'MDOCore' },
];

describe('filterPickItems', () => {
  it('matches every word in label or hint, case-insensitive', () => {
    expect(filterPickItems(items, 'mdocore').map((i) => i.id)).toEqual([1, 3]);
    expect(filterPickItems(items, 'suite sizing').map((i) => i.id)).toEqual([2]);
    expect(filterPickItems(items, '  ')).toHaveLength(3);
    expect(filterPickItems(items, 'nothing')).toEqual([]);
  });
});
