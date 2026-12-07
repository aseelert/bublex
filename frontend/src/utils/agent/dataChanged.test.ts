import { describe, expect, it } from 'vitest';
import { dataChangeFromSteps } from './dataChanged';

describe('dataChangeFromSteps', () => {
  it('ignores reads, failures and declined writes', () => {
    expect(dataChangeFromSteps([{ tool: 'bublex_get_note', arguments: { note_id: 3 }, ok: true, write: false }])).toBeNull();
    expect(dataChangeFromSteps([{ tool: 'bublex_update_note', arguments: { note_id: 3 }, ok: false, write: true }])).toBeNull();
    expect(dataChangeFromSteps([{ tool: 'bublex_update_note', arguments: { note_id: 3 }, ok: true, write: true, declined: true }])).toBeNull();
  });
  it('collects the changed note and account', () => {
    const change = dataChangeFromSteps([
      { tool: 'bublex_update_note', arguments: { note_id: 136, add_update: 'x' }, ok: true, write: true, result: JSON.stringify({ note: { id: 136, account_id: 2 } }) },
      { tool: 'bublex_create_action_item', arguments: { account_id: 2, note_ids: [136] }, ok: true, write: true },
    ]);
    expect(change).toEqual({ kinds: ['note', 'activity'], noteIds: [136], accountIds: [2] });
  });
  it('reads a created note from the result', () => {
    const change = dataChangeFromSteps([{ tool: 'bublex_create_note', arguments: { account_id: 5 }, ok: true, write: true, result: '{"note":{"id":200,"account_id":5}}' }]);
    expect(change?.noteIds).toEqual([200]);
    expect(change?.accountIds).toEqual([5]);
  });
  it('refreshes both stack parents and the child as soon as the stack write finishes', () => {
    const step = { tool: 'bublex_stack_note', write: true, ok: true, arguments: { note_id: 11, under_note_id: 144 } };
    expect(dataChangeFromSteps([{ ...step, running: true }])).toBeNull();
    expect(dataChangeFromSteps([{ ...step, result: '{"changed":false}' }])).toBeNull();
    expect(dataChangeFromSteps([{ ...step, result: '{"changed":true,"previous_under_note_id":33,"account_id":1}' }]))
      .toEqual({ kinds: ['note'], noteIds: [11, 144, 33], accountIds: [1] });
  });
});
