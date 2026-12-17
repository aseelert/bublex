import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountAnswer } from '../../../services/api';
import AskAccountPanel from './AskAccountPanel';
import { useAccountQuestion } from './useAccountQuestion';

const askAccount = vi.fn();
const createNote = vi.fn();
vi.mock('../../../services/api', () => ({
  askAccount: (...args: unknown[]) => askAccount(...args),
  createNote: (...args: unknown[]) => createNote(...args),
}));

const answer = (question: string): AccountAnswer => ({
  question,
  answer: `answer to ${question}`,
  sources: { people: [], play_groups: [], notes: [], contacts: [], wiki_pages: [{ slug: 'cdc', title: 'CDC page' }] },
});

function Harness({ id = 1 }: { id?: number }) {
  const q = useAccountQuestion(id, 'Acme');
  return <MemoryRouter><AskAccountPanel accountName="Acme" topic="CDC" q={q} /></MemoryRouter>;
}

const box = () => screen.getByRole('textbox');
async function ask(text: string) {
  fireEvent.change(box(), { target: { value: text } });
  await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }); });
}

describe('AskAccountPanel', () => {
  beforeEach(() => {
    askAccount.mockReset();
    createNote.mockReset();
    window.sessionStorage.clear();
    askAccount.mockImplementation((_id: number, q: string) => Promise.resolve(answer(q)));
  });

  it('shows the suggestion chips only while the conversation is empty', async () => {
    render(<Harness />);
    expect(screen.getByRole('button', { name: 'Who is responsible for CDC?' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start a new conversation' })).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Who is responsible for CDC?' })); });
    await screen.findByText('answer to Who is responsible for CDC?');
    expect(screen.queryByRole('button', { name: 'Who is responsible for CDC?' })).toBeNull();
  });

  it('stacks several turns in a polite log; older sources collapse into details', async () => {
    render(<Harness />);
    await ask('Prepare me to present CDC');
    await ask('Focus on the PoC');
    await screen.findByText('answer to Focus on the PoC');

    const log = screen.getByRole('log');
    expect(log.getAttribute('aria-live')).toBe('polite');
    expect(log.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText('answer to Prepare me to present CDC')).toBeTruthy();
    expect(log.querySelectorAll('details')).toHaveLength(1);
    expect(screen.getAllByText('CDC page')).toHaveLength(2);
  });

  it('Shift+Enter does not send', () => {
    render(<Harness />);
    fireEvent.change(box(), { target: { value: 'Prepare me to present CDC' } });
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true });
    expect(askAccount).not.toHaveBeenCalled();
  });

  it('turns Send into Stop and shows the loading state on the pending turn', async () => {
    let resolve!: (a: AccountAnswer) => void;
    askAccount.mockReturnValueOnce(new Promise<AccountAnswer>((r) => { resolve = r; }));
    render(<Harness />);
    await ask('Prepare me to present CDC');
    expect(screen.getByText(/Answering “Prepare me to present CDC” with the local model/)).toBeTruthy();
    fireEvent.change(box(), { target: { value: 'Focus on the PoC' } });
    // while the answer is written there is nothing to send with: the same button is the Stop button
    expect(screen.queryByRole('button', { name: 'Send question' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy();
    fireEvent.submit(box().closest('form') as HTMLFormElement);
    expect(askAccount).toHaveBeenCalledTimes(1);
    await act(async () => { resolve(answer('Prepare me to present CDC')); });
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Send question' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('New conversation clears the turns and brings the chips back', async () => {
    render(<Harness />);
    await ask('Prepare me to present CDC');
    await screen.findByText('answer to Prepare me to present CDC');
    fireEvent.click(screen.getByRole('button', { name: 'Start a new conversation' }));
    expect(screen.getByRole('log').querySelectorAll('li')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Who is responsible for CDC?' })).toBeTruthy();
    expect(window.sessionStorage.getItem('bublex.ask.1')).toBeNull();
  });

  it('restores the conversation from sessionStorage after a reload', async () => {
    const first = render(<Harness id={4} />);
    await ask('Prepare me to present CDC');
    await screen.findByText('answer to Prepare me to present CDC');
    first.unmount();
    render(<Harness id={4} />);
    expect(screen.getByText('answer to Prepare me to present CDC')).toBeTruthy();
  });

  it('shows the error with a retry on the failed turn and keeps earlier turns', async () => {
    askAccount
      .mockResolvedValueOnce(answer('Prepare me to present CDC'))
      .mockRejectedValueOnce({ response: { status: 503, data: { detail: 'Model not loaded' } } });
    render(<Harness />);
    await ask('Prepare me to present CDC');
    await ask('Focus on the PoC');
    expect(await screen.findByText('Model not loaded')).toBeTruthy();
    expect(screen.getByText('answer to Prepare me to present CDC')).toBeTruthy();

    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Retry: Focus on the PoC' })); });
    expect(await screen.findByText('answer to Focus on the PoC')).toBeTruthy();
    expect(screen.queryByText('Model not loaded')).toBeNull();
    expect(screen.getByText('answer to Prepare me to present CDC')).toBeTruthy();
  });

  it('Save as note sends the conversation to the notes API and confirms', async () => {
    createNote.mockResolvedValue({ id: 1 });
    render(<Harness />);
    await ask('Prepare me to present CDC');
    await screen.findByText('answer to Prepare me to present CDC');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Save conversation as note' })); });
    await waitFor(() => expect(screen.getByText('Saved as note')).toBeTruthy());
    expect(createNote.mock.calls[0][0]).toMatchObject({ account_id: 1, title: 'Ask · Prepare me to present CDC' });
    expect(createNote.mock.calls[0][0].content).toContain('**Q:** Prepare me to present CDC');
  });
});
