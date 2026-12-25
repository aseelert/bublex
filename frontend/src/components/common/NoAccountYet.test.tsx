import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

const found = vi.hoisted(() => vi.fn());
vi.mock('../../services/api/accounts.api', () => ({ getAccountsOutOfSight: found }));

import NoAccountYet from './NoAccountYet';

afterEach(cleanup);

it.each([
  ['none', 'Add account', /No accounts yet/],
  ['archived', 'Archived accounts', /All accounts are archived/],
  ['personal', 'Show personal accounts', /they are hidden/],
])('says why the list is empty: %s', async (why, button, text) => {
  found.mockResolvedValue(why);
  render(<MemoryRouter><NoAccountYet /></MemoryRouter>);
  expect(await screen.findByText(text)).toBeInTheDocument();
  expect(screen.getByText(button)).toBeInTheDocument();
});
