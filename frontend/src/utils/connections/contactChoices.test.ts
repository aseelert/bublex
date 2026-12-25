// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ContactRow } from '../../services/api/contacts-import.api';
import { hasEffect, initialState, toChoice } from './contactChoices';

const row = (over: Partial<ContactRow>): ContactRow => ({
  key: '0', name: 'Priya Nair', title: 'CTO', email: 'p@bluefield.example', phone: '', address: '', company: '', status: 'new',
  match: null, sure: true, customer: null, account: null, fill: {}, differs: {}, ...over,
});
const known = { status: 'update' as const, customer: { id: 7, name: 'Priya Nair' } };

describe('contacts import: what is ticked at first', () => {
  it('a new contact only when its company is an account', () => {
    expect(initialState(row({})).on).toBe(false);
    expect(initialState(row({ account: { id: 3, name: 'Bluefield Energy' } }))).toEqual({ on: true, accountId: 3, overwrite: [] });
  });
  it('a known contact with empty fields, but not when it may be another person', () => {
    expect(initialState(row({ ...known, fill: { title: 'CTO' } })).on).toBe(true);
    expect(initialState(row({ ...known, fill: { title: 'CTO' }, sure: false })).on).toBe(false);
    expect(initialState(row({ ...known, differs: { phone: { from: '1', to: '2' } } })).on).toBe(false);
  });
});

describe('contacts import: the request', () => {
  it('sends the filled fields and only the ticked changes', () => {
    const r = row({ ...known, fill: { title: 'CTO' }, differs: { phone: { from: '1', to: '2' }, email: { from: 'a', to: 'b' } } });
    expect(toChoice(r, { on: true, accountId: null, overwrite: ['phone'] })).toEqual({
      name: 'Priya Nair', customer_id: 7, account_ids: [], overwrite: ['phone'], title: 'CTO', phone: '2',
    });
  });
  it('a ticked contact without any change has no effect', () => {
    const r = row({ ...known, differs: { phone: { from: '1', to: '2' } } });
    expect(hasEffect(r, { on: true, accountId: null, overwrite: [] })).toBe(false);
    expect(hasEffect(r, { on: true, accountId: null, overwrite: ['phone'] })).toBe(true);
  });
  it('the same name with another address can become a second contact', () => {
    const r = row({ ...known, sure: false, differs: { email: { from: 'a', to: 'p@bluefield.example' } } });
    expect(toChoice(r, { on: true, accountId: 5, overwrite: ['email'], asNew: true })).toEqual({
      name: 'Priya Nair', account_ids: [5], overwrite: [], title: 'CTO', email: 'p@bluefield.example',
    });
  });
  it('a new contact carries its fields and account', () => {
    expect(toChoice(row({}), { on: true, accountId: 5, overwrite: [] })).toEqual({
      name: 'Priya Nair', account_ids: [5], overwrite: [], title: 'CTO', email: 'p@bluefield.example',
    });
  });
});
