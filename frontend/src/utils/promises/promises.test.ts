import { describe, expect, it } from 'vitest';
import type { ActionItem } from '../../types';
import { formatDe, isWaitingOnCustomer, mightHavePromises, owedSplit, rowToActivity, toRows, type PromiseSuggestion } from './promises';

const item = (over: Partial<ActionItem>): ActionItem => ({
  id: 1, account_id: 1, title: 't', status: 'open', position: 0, created_at: '', updated_at: '', ...over,
});
const person = { id: 1, name: 'Pat' } as never;
const customer = { id: 2, name: 'Chris' } as never;

describe('owedSplit', () => {
  it('counts internal vs customer-only open activities', () => {
    const items = [
      item({ id: 1, assigned_persons: [person] }),
      item({ id: 2, assigned_persons: [person], assigned_customers: [customer] }),
      item({ id: 3, assigned_customers: [customer] }),
      item({ id: 4 }),
      item({ id: 5, assigned_customers: [customer], status: 'completed' }),
      item({ id: 6, assigned_customers: [customer], is_archived: true }),
    ];
    expect(owedSplit(items)).toEqual({ ours: 2, theirs: 1 });
    expect(items.filter(isWaitingOnCustomer).map(i => i.id)).toEqual([3]);
  });
});

describe('mightHavePromises', () => {
  it('detects checkboxes and next-steps headings (German and English)', () => {
    expect(mightHavePromises('- [ ] Angebot senden')).toBe(true);
    expect(mightHavePromises('## Nächste Schritte\n- a')).toBe(true);
    expect(mightHavePromises('**Next steps**\n- a')).toBe(true);
    expect(mightHavePromises('- [x] done')).toBe(false);
    expect(mightHavePromises('plain text')).toBe(false);
    expect(mightHavePromises(null)).toBe(false);
  });
});

describe('rows and payload', () => {
  const s: PromiseSuggestion[] = [
    { text: 'Angebot senden', owner_side: 'ours', owner_name: 'Pat', person_id: 1, customer_id: null, due_date: '2026-12-04', source_quote: 'Pat schickt das Angebot', source: 'ai' },
    { text: 'Zugang einrichten', owner_side: 'customer', owner_name: 'Chris', person_id: null, customer_id: 2, due_date: null, source_quote: 'Zugang einrichten', source: 'checkbox' },
  ];
  it('assigns ours to the person and theirs to the customer contact', () => {
    const rows = toRows(s);
    expect(rows.every(r => r.selected)).toBe(true);
    expect(rowToActivity(rows[0], 9, 5)).toMatchObject({ account_id: 9, note_ids: [5], assigned_person_ids: [1], customer_ids: [], due_date: '2026-12-04', description: 'Pat schickt das Angebot' });
    const theirs = rowToActivity(rows[1], 9, 5);
    expect(theirs).toMatchObject({ assigned_person_ids: [], customer_ids: [2], due_date: null });
    expect(theirs.description).toBeUndefined();
  });
  it('drops the owner that does not fit the side', () => {
    const row = { ...toRows(s)[0], side: 'customer' as const };
    expect(rowToActivity(row, 1, 1)).toMatchObject({ assigned_person_ids: [], customer_ids: [] });
  });
});

describe('formatDe', () => {
  it('formats DD.MM.YYYY', () => {
    expect(formatDe('2026-12-04')).toBe('04.12.2026');
    expect(formatDe(null)).toBe('');
  });
});
