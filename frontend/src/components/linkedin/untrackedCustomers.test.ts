import { describe, expect, it } from 'vitest';
import { untrackedCustomers } from './LinkedInContactsPanel';

const customers = [
  { id: 1, name: 'Taylor Brooks', title: 'Data Governance', created_at: '' },
  { id: 2, name: 'Casey Patel', title: 'Head of Data', created_at: '' },
  { id: 3, name: 'Marcus Lee', created_at: '' },
];

describe('untrackedCustomers', () => {
  it('leaves out contacts that are already tracked, by id or by name', () => {
    const tracked = [{ customer_id: 1, name: 'Taylor Brooks' }, { customer_id: null, name: 'marcus lee ' }];
    expect(untrackedCustomers(customers, tracked).map((c) => c.id)).toEqual([2]);
  });

  it('filters by name or title and sorts by name', () => {
    expect(untrackedCustomers(customers, [], 'data').map((c) => c.name)).toEqual(['Casey Patel', 'Taylor Brooks']);
    expect(untrackedCustomers(customers, []).map((c) => c.name)).toEqual(['Casey Patel', 'Marcus Lee', 'Taylor Brooks']);
  });
});
