import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note } from '../types';

const updateNote = vi.fn();
const showToast = vi.fn();
vi.mock('../services/api', () => ({ updateNote: (...a: unknown[]) => updateNote(...a) }));
vi.mock('../components/common/Toast', () => ({ showToast: (...a: unknown[]) => showToast(...a) }));
const { useTaskTicks } = await import('./useTaskTicks');

const note = { id: 1, content: '- [ ] a\n- [ ] b\n- [ ] c', updated_at: 't0' } as Note;
const deferred = () => {
  let resolve!: (n: Partial<Note>) => void; let reject!: (e: unknown) => void;
  const promise = new Promise((a, b) => { resolve = a as typeof resolve; reject = b; });
  return { promise, resolve, reject };
};

beforeEach(() => { updateNote.mockReset(); showToast.mockReset(); });

describe('useTaskTicks', () => {
  it('shows ticks at once and sends the ones made during a save together, based on the saved version', async () => {
    const first = deferred();
    updateNote.mockReturnValueOnce(first.promise);
    updateNote.mockImplementationOnce(async (_id, body) => ({ ...note, content: body.content, updated_at: 't2' }));
    const onSaved = vi.fn();
    const { result } = renderHook(() => useTaskTicks(note, onSaved));
    act(() => result.current.toggle(1, true));
    act(() => result.current.toggle(2, true));
    act(() => result.current.toggle(3, true));
    expect(result.current.content).toBe('- [x] a\n- [x] b\n- [x] c');
    await act(async () => first.resolve({ ...note, content: '- [x] a\n- [ ] b\n- [ ] c', updated_at: 't1' }));
    expect(updateNote.mock.calls).toEqual([
      [1, { content: '- [x] a\n- [ ] b\n- [ ] c', expected_updated_at: 't0' }],
      [1, { content: '- [x] a\n- [x] b\n- [x] c', expected_updated_at: 't1' }],
    ]);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0][0].updated_at).toBe('t2');
  });

  it('drops the tick and shows the current note after a change elsewhere', async () => {
    const current = { ...note, content: 'new text', updated_at: 't9' };
    updateNote.mockRejectedValueOnce({ response: { status: 409, data: { detail: { code: 'edit_conflict', current } } } });
    const onSaved = vi.fn();
    const { result } = renderHook(() => useTaskTicks(note, onSaved));
    await act(async () => result.current.toggle(1, true));
    expect(onSaved).toHaveBeenCalledWith(current);
    expect(result.current.content).toBe(note.content);
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('takes the tick back when saving fails', async () => {
    updateNote.mockRejectedValueOnce(new Error('offline'));
    const onSaved = vi.fn();
    const { result } = renderHook(() => useTaskTicks(note, onSaved));
    await act(async () => result.current.toggle(1, true));
    expect(result.current.content).toBe(note.content);
    expect(onSaved).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('does not reopen a note the user has left', async () => {
    const first = deferred();
    updateNote.mockReturnValueOnce(first.promise);
    const onSaved = vi.fn();
    const { result, rerender } = renderHook(({ n }) => useTaskTicks(n, onSaved), { initialProps: { n: note } });
    act(() => result.current.toggle(1, true));
    rerender({ n: { ...note, id: 2, content: 'other' } });
    expect(result.current.content).toBe('other');
    await act(async () => first.resolve({ ...note, updated_at: 't1' }));
    expect(onSaved).not.toHaveBeenCalled();
  });
});
