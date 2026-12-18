import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import GoalsPage from './GoalsPage';

const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, String(v)),
  removeItem: (k: string) => void memory.delete(k), clear: () => memory.clear(), key: () => null, get length() { return memory.size; },
});

const state = vi.hoisted(() => ({ off: [] as string[] }));
const api = vi.hoisted(() => ({ scan: vi.fn(), goals: vi.fn(), sugg: vi.fn() }));
vi.mock('../../hooks/useFeatureFlags', () => ({ useFeatureFlags: () => (k: string) => !state.off.includes(k) }));
vi.mock('../common/TopNav', () => ({ default: () => null }));
vi.mock('../common/AiModelPill', () => ({ default: () => <span data-testid="model-pill" /> }));
vi.mock('../../services/api/goals.api', () => ({
  getGoals: api.goals, getGoalSuggestions: api.sugg, startGoalScan: api.scan,
  getGoalScan: vi.fn(), stopGoalScan: vi.fn(), getGoal: vi.fn(),
}));

const suggestion = { id: 5, goal_id: 1, goal_title: 'Grow Acme Retail', title: 'Signed the renewal', description: null, state: 'suggested' };
const Where = () => <div data-testid="where">{useLocation().pathname + useLocation().search}</div>;
const mount = () => render(<MemoryRouter><GoalsPage /><Where /></MemoryRouter>);

function setup(off: string[]) {
  state.off = off;
  api.goals.mockResolvedValue({ goals: [], years: [2026], groups: [], tool_url: null, tool_label: null });
  api.sugg.mockResolvedValue([suggestion]);
}
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Goals page with Goals from notes switched off (#120)', () => {
  it('shows Check disabled with the explanation and a link to the switch, and keeps To review with a note', async () => {
    setup(['goal_matching']);
    const user = userEvent.setup();
    mount();
    const check = await screen.findByTestId('goal-scan');
    expect(check).toBeDisabled();
    expect(check).toHaveAttribute('title', expect.stringContaining('Goals from notes is switched off'));
    expect(screen.getByText(/Notes and activities are not checked/)).toBeInTheDocument();
    expect(screen.queryByTestId('model-pill')).toBeNull();
    expect(await screen.findByTestId('goal-suggestions')).toBeInTheDocument();
    expect(screen.getByText(/so no new suggestions come in/)).toBeInTheDocument();
    await user.click(screen.getAllByRole('link', { name: /Open Features/ })[0]);
    expect(screen.getByTestId('where')).toHaveTextContent('feature=goal_matching');
    expect(api.scan).not.toHaveBeenCalled();
  });

  it('changes nothing with the flag on', async () => {
    setup([]);
    mount();
    const check = await screen.findByTestId('goal-scan');
    expect(check).toBeEnabled();
    expect(screen.getByTestId('model-pill')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('goal-suggestions')).toBeInTheDocument());
    expect(screen.queryByText(/so no new suggestions come in/)).toBeNull();
    expect(screen.queryByRole('link', { name: /Open Features/ })).toBeNull();
  });
});
