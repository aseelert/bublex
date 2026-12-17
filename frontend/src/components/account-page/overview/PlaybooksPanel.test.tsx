import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Account } from '../../../types';
import type { AccountAnswer, AccountOverview, PlaybookResult } from '../../../services/api';
import AccountOverviewCard from '../AccountOverviewCard';

const askAccount = vi.fn();
const runPlaybook = vi.fn();
vi.mock('../../../services/api', () => ({
  askAccount: (...args: unknown[]) => askAccount(...args),
  runPlaybook: (...args: unknown[]) => runPlaybook(...args),
  createNote: vi.fn(),
  getAccountOverview: () => Promise.resolve(overview),
  getAccountNews: () => Promise.resolve(null),
  getPlaybooks: () => Promise.resolve({ playbooks: [{ name: 'great-demo', description: 'Demo storyline' },
    { name: 'who-to-propose', description: 'Who to propose an offering to', form: 'offering' }] }),
}));
vi.mock('../../personal-sources/usePersonalSourcesEnabled', () => ({ usePersonalSourcesEnabled: () => true }));

const overview: AccountOverview = {
  account_id: 1, wiki_slug: null, recent: [], entries_90_days: 0, open_activities: 0, next_activities: [], planned: [],
  topics: [{ topic: 'Kafka', mentions: 3 }], themes: [], plays: [], organisation: null,
};
const account = { id: 1, name: 'Acme', assigned_customers: [] } as unknown as Account;
const result: PlaybookResult = {
  skill: 'great-demo', request: 'Topic / product: Kafka', output: 'Demo storyline for Kafka', note_id: null,
  wiki_pages: [{ slug: 'kafka', title: 'Kafka page' }],
};
const answer = (question: string): AccountAnswer => ({
  question, answer: `answer to ${question}`, sources: { people: [], play_groups: [], notes: [], contacts: [] },
});
const seed = { question: 'Playbook "Great demo": Topic / product: Kafka', answer: 'Demo storyline for Kafka' };

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/** The playbooks live in their own tab of the intelligence hub. */
async function openPlaybooksTab() {
  render(<MemoryRouter><AccountOverviewCard account={account} /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('tab', { name: /Playbooks/ }));
}
async function runGreatDemo() {
  await openPlaybooksTab();
  fireEvent.click(await screen.findByRole('button', { name: /Great demo/ }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Run/ })); });
  await screen.findByText('Demo storyline for Kafka');
}
const chatBox = () => screen.getByRole('textbox', { name: 'Continue in chat' });
async function continueWith(text: string) {
  fireEvent.change(chatBox(), { target: { value: text } });
  await act(async () => { fireEvent.keyDown(chatBox(), { key: 'Enter' }); });
}

describe('PlaybooksPanel · Continue in chat', () => {
  const scrollIntoView = vi.fn();
  beforeEach(() => {
    askAccount.mockReset();
    runPlaybook.mockReset();
    scrollIntoView.mockReset();
    window.sessionStorage.clear();
    Element.prototype.scrollIntoView = scrollIntoView;
    runPlaybook.mockResolvedValue(result);
    askAccount.mockImplementation((_id: number, q: string) => Promise.resolve(answer(q)));
  });
  afterEach(() => { delete (Element.prototype as Partial<Element>).scrollIntoView; });

  it('seeds the playbook turn once, sends the follow-up with it as history and scrolls to Ask', async () => {
    await runGreatDemo();
    await continueWith('Make it against NATS');

    expect(askAccount).toHaveBeenCalledWith(1, 'Make it against NATS', [seed], expect.any(AbortSignal));
    expect(scrollIntoView).toHaveBeenCalledTimes(2); // once to the playbook answer, once to Ask
    const log = screen.getByRole('log');
    expect(log.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText('Playbook · Great demo')).toBeTruthy();
    expect(screen.getAllByText('Kafka page').length).toBeGreaterThanOrEqual(2);
    await screen.findByText('answer to Make it against NATS');
  });

  it('Suggest next actions asks the chat and scrolls to it', async () => {
    render(<MemoryRouter><AccountOverviewCard account={account} /></MemoryRouter>);
    await screen.findByText(/in 90 days/);
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: /Suggest next actions/ })); });
    expect(askAccount).toHaveBeenCalledWith(1, expect.stringMatching(/next best actions for Acme/), [], expect.any(AbortSignal));
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('an offering playbook asks for the pasted offering only and sends it labelled', async () => {
    await openPlaybooksTab();
    fireEvent.click(await screen.findByRole('button', { name: /Who to propose/ }));
    expect(screen.queryByText(/Who will be there/)).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Offering' }), { target: { value: 'Fleet demo: real-time + agentic' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Run/ })); });
    expect(runPlaybook).toHaveBeenCalledWith(1, 'who-to-propose', expect.stringContaining('Offering: Fleet demo: real-time + agentic'), expect.any(AbortSignal));
    expect(runPlaybook.mock.calls[0][2]).not.toMatch(/Attendees|Meeting \/ goal/);
  });

  it('a too-long request says so instead of blaming Ollama', async () => {
    runPlaybook.mockRejectedValueOnce({ response: { status: 422, data: { detail: [{ msg: 'String should have at most 12000 characters' }] } } });
    await runGreatDemo().catch(() => undefined);
    expect(await screen.findByText(/at most 12000 characters/)).toBeTruthy();
  });

  it('a second Continue does not seed the playbook again', async () => {
    await runGreatDemo();
    await continueWith('Make it against NATS');
    await screen.findByText('answer to Make it against NATS');
    await continueWith('Shorten to 5 points for the CIO');

    expect(askAccount).toHaveBeenLastCalledWith(1, 'Shorten to 5 points for the CIO', [
      seed, { question: 'Make it against NATS', answer: 'answer to Make it against NATS' },
    ], expect.any(AbortSignal));
    expect(screen.getAllByText('Playbook · Great demo')).toHaveLength(1);
    expect(screen.getByRole('log').querySelectorAll('li')).toHaveLength(3);
  });

  it('is disabled with a hint while an Ask answer is pending', async () => {
    const first = deferred<AccountAnswer>();
    askAccount.mockReturnValueOnce(first.promise);
    await runGreatDemo();
    await continueWith('Make it against NATS');

    fireEvent.change(chatBox(), { target: { value: 'Draft the follow-up email' } });
    expect((screen.getByRole('button', { name: /Continue in chat/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Wait for the answer in Ask below/)).toBeTruthy();
    await act(async () => { fireEvent.keyDown(chatBox(), { key: 'Enter' }); });
    expect(askAccount).toHaveBeenCalledTimes(1);

    await act(async () => { first.resolve(answer('Make it against NATS')); });
    expect((screen.getByRole('button', { name: /Continue in chat/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});
