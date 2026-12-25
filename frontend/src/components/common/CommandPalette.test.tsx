import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import GlobalHotkeys from './GlobalHotkeys';
import { LayoutProvider } from '../../contexts/LayoutContext';
import { resetHotkeys } from '../../utils/hotkeys/registry';

// Node 26 ships an experimental, unusable `localStorage` that hides jsdom's: use a plain in-memory one
const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, String(v)),
  removeItem: (k: string) => void memory.delete(k), clear: () => memory.clear(), key: () => null, get length() { return memory.size; },
});

const api = vi.hoisted(() => ({ accounts: vi.fn(), items: vi.fn(), search: vi.fn() }));
vi.mock('../../services/api', () => ({ getAccounts: api.accounts, getActionItems: api.items, searchNotes: api.search }));
vi.mock('../personal-sources/usePersonalSourcesEnabled', () => ({ usePersonalSourcesEnabled: () => true, useNewsEnabled: () => false, usePresalesLoopEnabled: () => null }));
vi.mock('../../hooks/useFeatureFlags', () => ({ useFeatureFlags: () => () => true }));

const Where = () => <div data-testid="where">{useLocation().pathname + useLocation().search}</div>;
const mount = () => render(
  <LayoutProvider><MemoryRouter><button>before</button><input aria-label="field" /><GlobalHotkeys /><Where /></MemoryRouter></LayoutProvider>,
);

beforeEach(() => {
  api.accounts.mockResolvedValue([{ id: 1, name: 'Acme Retail', notes_count: 3 }, { id: 2, name: 'Bluefield Energy', notes_count: 5 }]);
  api.items.mockResolvedValue([{ id: 9, title: 'Send the offer', account_id: 1, status: 'open' }]);
  api.search.mockResolvedValue([]);
});
afterEach(() => { resetHotkeys(); localStorage.clear(); vi.clearAllMocks(); });

describe('command palette and cheat-sheet', () => {
  it('opens with Ctrl+K even from a field, is a labelled dialog and returns the focus on Escape', async () => {
    const user = userEvent.setup();
    mount();
    const before = screen.getByRole('button', { name: 'before' });
    before.focus();
    await user.keyboard('{Control>}k{/Control}');
    const dlg = await screen.findByRole('dialog', { name: 'Command palette' });
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByRole('combobox')).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(before).toHaveFocus();
  });

  it('filters, moves with arrows and opens the account with Enter', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Control>}k{/Control}');
    await screen.findByRole('option', { name: /Acme Retail/ }).catch(() => undefined);
    await user.type(screen.getByRole('combobox'), 'blue');
    const opts = await screen.findAllByRole('option');
    expect(opts[0]).toHaveTextContent('Bluefield Energy');
    expect(screen.queryByText('Acme Retail')).toBeNull();
    await user.keyboard('{Enter}');
    expect(screen.getByTestId('where')).toHaveTextContent('/?account=2');
    expect(JSON.parse(localStorage.getItem('bublex.paletteRecent')!)[0].title).toBe('Bluefield Energy');
  });

  it('opens the pages that are switched on and leaves the others out', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByRole('combobox'), 'go to');
    expect(await screen.findByRole('option', { name: /Go to Wiki/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Go to LinkedIn/ })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Go to (News|PreSales)/ })).toBeNull();
    await user.click(screen.getByRole('option', { name: /Go to Goals/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/goals');
  });

  it('offers Add account when a new note needs one and there is none', async () => {
    api.accounts.mockResolvedValue([]);
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByRole('combobox'), 'new note');
    await user.keyboard('{Enter}');
    await user.click(await screen.findByRole('option', { name: /Add account/ }));
    expect(screen.getByTestId('where')).toHaveTextContent('/settings?section=accounts');
  });

  it('New note asks for the account and then opens the editor address', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Control>}k{/Control}');
    await user.type(screen.getByRole('combobox'), 'new note');
    await user.keyboard('{Enter}');
    const acme = await screen.findByRole('option', { name: /Acme Retail/ });
    expect(screen.getByRole('combobox')).toHaveAttribute('placeholder', 'New note: which account?');
    await user.click(acme);
    expect(screen.getByTestId('where')).toHaveTextContent('/?account=1&new=1');
  });

  it('Tab stays inside the palette', async () => {
    const user = userEvent.setup();
    mount();
    await user.keyboard('{Control>}k{/Control}');
    const dlg = await screen.findByRole('dialog', { name: 'Command palette' });
    for (let i = 0; i < 4; i++) { await user.tab(); expect(dlg.contains(document.activeElement)).toBe(true); }
  });

  it('? opens the shortcut sheet outside fields, not inside them; / goes to search', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByLabelText('field'));
    await user.keyboard('?');
    expect(screen.queryByRole('dialog')).toBeNull();
    await user.keyboard('/');
    expect(screen.getByTestId('where')).toHaveTextContent('/');
    expect(screen.getByTestId('where').textContent).toBe('/');
    (document.activeElement as HTMLElement).blur();
    await user.keyboard('?');
    const sheet = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' });
    expect(sheet).toHaveTextContent('Open the command palette');
    expect(sheet).toHaveTextContent('Show the keyboard shortcuts');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('/ outside a field opens the search page', async () => {
    const user = userEvent.setup();
    mount();
    await act(async () => { fireEvent.keyDown(document.body, { key: '/' }); });
    expect(screen.getByTestId('where')).toHaveTextContent('/search');
    void user;
  });
});

it('says that the accounts could not be loaded instead of "no account yet"', async () => {
  api.accounts.mockRejectedValue(new Error('offline'));
  const user = userEvent.setup();
  mount();
  await user.keyboard('{Control>}k{/Control}');
  await user.type(await screen.findByRole('combobox'), 'New note{Enter}');
  expect(await screen.findByText(/Could not load the accounts/)).toBeInTheDocument();
  expect(screen.queryByText('Add account')).toBeNull();
});
