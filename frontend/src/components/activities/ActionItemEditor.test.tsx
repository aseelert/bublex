import { act, cleanup, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionItem, Person } from '../../types';

/** What the activity editor saves; the window itself is replaced by a probe. */
const person = (id: number, name: string) => ({ id, name }) as Person;
const rewriteNote = vi.fn();
let general: number | null = 9;
vi.mock('../../services/api', () => ({
  getAllAccountNotes: async () => [],
  getAccountPersons: async () => [person(1, 'Alex Morgan'), person(2, 'Priya Nair')],
  getCustomers: async () => [],
  getDefaultActivityAccount: async () => ({ id: general, name: 'General Activities' }),
  getProductHighlights: async () => [],
  rewriteNote: (...a: unknown[]) => rewriteNote(...a),
}));
vi.mock('../../hooks/useFeatureFlags', () => ({ useFeatureFlags: () => () => true }));
interface Form {
  availablePersons: Person[]; selectedPersonIds: number[]; defaultAccount: { id: number } | null;
  togglePerson: (id: number) => void; unassignAll: () => void; setDescription: (v: string) => void; setAccountId: (id: number) => void;
  onSave: (close?: boolean) => unknown; onRewrite: () => Promise<void>;
}
let form: Form;
vi.mock('./BubbleActionItemEditor', () => ({ default: (props: { s: Form }) => { form = props.s; return null; } }));

import ActionItemEditor from './ActionItemEditor';

const onSave = vi.fn().mockResolvedValue({});
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 5)); });
const item = (ids: number[]) => ({
  id: 5, account_id: 1, title: 'Send the offer', description: 'x', status: 'open', note_ids: [],
  assigned_person_ids: ids, assigned_persons: ids.map((id) => person(id, `Person ${id}`)),
}) as unknown as ActionItem;
async function open(it: ActionItem | null) {
  render(<ActionItemEditor item={it} accounts={[]} onSave={onSave} onClose={() => undefined} />);
  await settle();
}
const save = async () => { await act(async () => { await form.onSave(false); }); return onSave.mock.calls[0][0].assigned_person_ids; };

beforeEach(() => { cleanup(); vi.clearAllMocks(); general = 9; });

describe('owners who are not on the account', () => {
  it('are shown and stay when another owner is removed', async () => {
    await open(item([1, 3]));
    expect(form.availablePersons.map((p) => p.id)).toEqual([1, 2, 3]);
    act(() => { form.togglePerson(1); });
    expect(await save()).toEqual([3]);
  });

  it('are removed when the user removes them', async () => {
    await open(item([3]));
    act(() => { form.togglePerson(3); });
    expect(await save()).toEqual([]);
  });

  it('are removed with "Unassigned"', async () => {
    await open(item([1, 3]));
    act(() => { form.unassignAll(); });
    expect(await save()).toEqual([]);
  });
});

it('rewrites the text of a general activity whose account does not exist yet', async () => {
  general = null;
  rewriteNote.mockResolvedValue({ rewritten_content: 'better' });
  await open(null);
  act(() => { form.setAccountId(form.defaultAccount!.id); form.setDescription('text'); });
  await act(async () => { await form.onRewrite(); });
  expect(rewriteNote.mock.calls[0][1]).toBeNull();
});
