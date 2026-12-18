import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountAnswer } from '../../../services/api';
import { useAccountQuestion } from './useAccountQuestion';
import { playbookTurn } from './askConversation';

const askAccount = vi.fn();
const createNote = vi.fn();
vi.mock('../../../services/api', () => ({
  askAccount: (...args: unknown[]) => askAccount(...args),
  createNote: (...args: unknown[]) => createNote(...args),
}));

const answer = (question: string, text = `answer to ${question}`): AccountAnswer => ({
  question,
  answer: text,
  sources: { people: [], play_groups: [], notes: [], contacts: [] },
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('useAccountQuestion', () => {
  beforeEach(() => {
    askAccount.mockReset();
    createNote.mockReset();
    window.sessionStorage.clear();
  });

  it('sends the earlier answered turns as history, oldest first', async () => {
    askAccount.mockImplementation((_id: number, q: string) => Promise.resolve(answer(q)));
    const { result } = renderHook(() => useAccountQuestion(1, 'Acme'));
    await act(async () => { await result.current.submit('Prepare me to present CDC'); });
    await act(async () => { await result.current.submit('Focus on the PoC'); });

    expect(askAccount).toHaveBeenNthCalledWith(1, 1, 'Prepare me to present CDC', [], expect.any(AbortSignal));
    expect(askAccount).toHaveBeenNthCalledWith(2, 1, 'Focus on the PoC', [
      { question: 'Prepare me to present CDC', answer: 'answer to Prepare me to present CDC' },
    ], expect.any(AbortSignal));
    expect(result.current.turns.map((t) => t.question)).toEqual(['Prepare me to present CDC', 'Focus on the PoC']);
  });

  it('stop takes a new question out again and hands it back to the input box', async () => {
    const first = deferred<AccountAnswer>();
    askAccount.mockImplementation((_id: number, _q: string, _h: unknown, signal: AbortSignal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' })));
        void first.promise.then(resolve);
      }));
    const { result } = renderHook(() => useAccountQuestion(1, 'Acme'));
    let p!: Promise<void>;
    act(() => { p = result.current.submit('Who decides on the pilot?'); });
    expect(result.current.busy).toBe(true);
    expect(result.current.question).toBe('');
    await act(async () => { result.current.stop(); await p; });
    expect(askAccount.mock.calls[0][3].aborted).toBe(true);
    expect(result.current.busy).toBe(false);
    expect(result.current.turns).toEqual([]);
    expect(result.current.question).toBe('Who decides on the pilot?');
    // a late answer of the stopped request changes nothing
    await act(async () => { first.resolve(answer('Who decides on the pilot?')); await Promise.resolve(); });
    expect(result.current.turns).toEqual([]);
  });

  it('a stop from the AI indicator (499 ai_stopped) puts a retried turn back to what it showed', async () => {
    askAccount.mockRejectedValueOnce({ response: { status: 503, data: { detail: 'The local model is not available.' } } });
    const { result } = renderHook(() => useAccountQuestion(1, 'Acme'));
    await act(async () => { await result.current.submit('Who decides on the pilot?'); });
    const failed = result.current.turns[0];
    expect(failed.error).toBeTruthy();
    askAccount.mockRejectedValueOnce({ response: { status: 499, data: { error: 'ai_stopped', detail: 'Stopped by you. Nothing was saved.' } } });
    await act(async () => { await result.current.retry(failed.id); });
    expect(result.current.busy).toBe(false);
    expect(result.current.turns).toEqual([failed]);
  });

  it('caps the history to the last 6 turns and each answer to 4000 characters', async () => {
    askAccount.mockImplementation((_id: number, q: string) => Promise.resolve(answer(q, 'x'.repeat(5000))));
    const { result } = renderHook(() => useAccountQuestion(1));
    for (let i = 1; i <= 8; i++) await act(async () => { await result.current.submit(`Question ${i}`); });

    const history = askAccount.mock.calls[7][2] as { question: string; answer: string }[];
    expect(history.map((h) => h.question)).toEqual(['Question 2', 'Question 3', 'Question 4', 'Question 5', 'Question 6', 'Question 7']);
    expect(history.every((h) => h.answer.length === 4000)).toBe(true);
  });

  it('does not send while a turn is waiting', async () => {
    const first = deferred<AccountAnswer>();
    askAccount.mockReturnValueOnce(first.promise);
    const { result } = renderHook(() => useAccountQuestion(1));
    let p!: Promise<void>;
    act(() => { p = result.current.submit('Who owns Sentinel?'); });
    expect(result.current.busy).toBe(true);
    await act(async () => { await result.current.submit('Who leads K-DS?'); });
    expect(askAccount).toHaveBeenCalledTimes(1);
    await act(async () => { first.resolve(answer('Who owns Sentinel?')); await p; });
    expect(result.current.busy).toBe(false);
  });

  it('drops an answer that arrives after New conversation', async () => {
    const first = deferred<AccountAnswer>();
    askAccount.mockReturnValueOnce(first.promise);
    const { result } = renderHook(() => useAccountQuestion(1));
    let p!: Promise<void>;
    act(() => { p = result.current.submit('Who owns Sentinel?'); });
    act(() => result.current.reset());
    await act(async () => { first.resolve(answer('Who owns Sentinel?')); await p; });
    expect(result.current.turns).toEqual([]);
  });

  it('drops an answer for an account that is no longer shown and loads that account’s own conversation', async () => {
    const first = deferred<AccountAnswer>();
    askAccount.mockReturnValueOnce(first.promise);
    const { result, rerender } = renderHook(({ id }) => useAccountQuestion(id), { initialProps: { id: 1 } });
    let p!: Promise<void>;
    act(() => { p = result.current.submit('Who owns Sentinel?'); });
    rerender({ id: 2 });
    await act(async () => { first.resolve(answer('Who owns Sentinel?')); await p; });
    expect(result.current.turns).toEqual([]);
  });

  it('ignores questions shorter than three characters', async () => {
    const { result } = renderHook(() => useAccountQuestion(1));
    await act(async () => { await result.current.submit('  a '); });
    expect(askAccount).not.toHaveBeenCalled();
  });

  it('keeps the conversation in sessionStorage per account, at most 20 turns', async () => {
    askAccount.mockImplementation((_id: number, q: string) => Promise.resolve(answer(q)));
    const { result, unmount } = renderHook(() => useAccountQuestion(7));
    for (let i = 1; i <= 22; i++) await act(async () => { await result.current.submit(`Question ${i}`); });
    unmount();

    const again = renderHook(() => useAccountQuestion(7)).result;
    expect(again.current.turns).toHaveLength(20);
    expect(again.current.turns[0].question).toBe('Question 3');
    expect(again.current.turns[19].answer?.answer).toBe('answer to Question 22');
    expect(renderHook(() => useAccountQuestion(8)).result.current.turns).toEqual([]);
  });

  it('starts empty when sessionStorage throws or holds garbage', () => {
    window.sessionStorage.setItem('bublex.ask.3', '{not json');
    expect(renderHook(() => useAccountQuestion(3)).result.current.turns).toEqual([]);
    const spy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(renderHook(() => useAccountQuestion(4)).result.current.turns).toEqual([]);
    spy.mockRestore();
  });

  it('shows the error on the failed turn, keeps earlier turns, and retries with the same history', async () => {
    askAccount
      .mockResolvedValueOnce(answer('Prepare me to present CDC'))
      .mockRejectedValueOnce({ response: { status: 503, data: { detail: 'Model not loaded' } } })
      .mockResolvedValueOnce(answer('Focus on the PoC'));
    const { result } = renderHook(() => useAccountQuestion(1));
    await act(async () => { await result.current.submit('Prepare me to present CDC'); });
    await act(async () => { await result.current.submit('Focus on the PoC'); });

    expect(result.current.turns[0].answer?.answer).toBe('answer to Prepare me to present CDC');
    expect(result.current.turns[1].error).toBe('Model not loaded');

    await act(async () => { await result.current.retry(result.current.turns[1].id); });
    expect(askAccount.mock.calls[2]).toEqual([1, 'Focus on the PoC', [{ question: 'Prepare me to present CDC', answer: 'answer to Prepare me to present CDC' }], expect.any(AbortSignal)]);
    expect(result.current.turns).toHaveLength(2);
    expect(result.current.turns[1].error).toBeUndefined();
    expect(result.current.turns[1].answer?.answer).toBe('answer to Focus on the PoC');
  });

  it('explains 409 and network errors', async () => {
    askAccount.mockRejectedValueOnce({ response: { status: 409, data: {} } }).mockRejectedValueOnce(new Error('Network Error'));
    const { result } = renderHook(() => useAccountQuestion(1));
    await act(async () => { await result.current.submit('Who owns Sentinel?'); });
    expect(result.current.turns[0].error).toMatch(/busy/);
    await act(async () => { await result.current.retry(result.current.turns[0].id); });
    expect(result.current.turns[0].error).toMatch(/could not be reached/);
  });

  it('saves the whole conversation as a note on the account', async () => {
    askAccount.mockImplementation((_id: number, q: string) => Promise.resolve(answer(q)));
    createNote.mockResolvedValue({ id: 99 });
    const { result } = renderHook(() => useAccountQuestion(5, 'Acme'));
    await act(async () => { await result.current.submit('Prepare me to present CDC to the data platform team'); });
    await act(async () => { await result.current.submit('Who must be in the room?'); });
    await act(async () => { await result.current.saveNote(); });

    expect(createNote).toHaveBeenCalledTimes(1);
    const note = createNote.mock.calls[0][0];
    expect(note.account_id).toBe(5);
    expect(note.title).toBe('Ask · Prepare me to present CDC to the data platform team');
    expect(note.content).toContain('**Q:** Prepare me to present CDC to the data platform team\n\nanswer to Prepare me to present CDC to the data platform team');
    expect(note.content).toContain('**Q:** Who must be in the room?');
    expect(note.content).toMatch(/Conversation about Acme · \d{4}-\d{2}-\d{2}/);
    expect(note.tags).toEqual(['ask']);
    expect(result.current.saved).toBe(true);
  });

  it('shows a save error inline', async () => {
    askAccount.mockResolvedValue(answer('Who owns Sentinel?'));
    createNote.mockRejectedValueOnce({ response: { data: { detail: 'Account not found' } } });
    const { result } = renderHook(() => useAccountQuestion(5));
    await act(async () => { await result.current.submit('Who owns Sentinel?'); });
    await act(async () => { await result.current.saveNote(); });
    expect(result.current.saveError).toBe('Account not found');
    expect(result.current.saved).toBe(false);
  });
  it('seeds a playbook turn once, sends it as history, refuses while pending and saves it in the note', async () => {
    askAccount.mockImplementation((_id: number, q: string) => Promise.resolve(answer(q)));
    createNote.mockResolvedValue({ id: 1 });
    const seed = playbookTurn({ skill: 'great-demo', request: '', output: 'Storyline', note_id: null });
    const { result } = renderHook(() => useAccountQuestion(1, 'Acme'));
    act(() => { expect(result.current.seedTurn(seed)).toBe(true); });
    act(() => { result.current.seedTurn(seed); });
    expect(result.current.turns).toHaveLength(1);
    expect(result.current.turns[0].question).toBe('Playbook "Great demo": Apply to this account');

    const first = deferred<AccountAnswer>();
    askAccount.mockReturnValueOnce(first.promise);
    let p!: Promise<void>;
    act(() => { p = result.current.submit('Make it against NATS'); });
    expect(askAccount).toHaveBeenCalledWith(1, 'Make it against NATS', [{ question: 'Playbook "Great demo": Apply to this account', answer: 'Storyline' }], expect.any(AbortSignal));
    act(() => { expect(result.current.seedTurn(playbookTurn({ skill: 'x', request: '', output: 'Other', note_id: null }))).toBe(false); });
    await act(async () => { first.resolve(answer('Make it against NATS')); await p; });
    expect(result.current.turns).toHaveLength(2);

    await act(async () => { await result.current.saveNote(); });
    expect(createNote.mock.calls[0][0].content).toContain('**Q:** Playbook "Great demo": Apply to this account\n\nStoryline');
  });
});
