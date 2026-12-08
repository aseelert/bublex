import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = { connectivity: 'online' as 'online' | 'offline' | 'backend-down' };
vi.mock('../../hooks/useAppHealth', () => ({
  useAppHealth: () => ({ connectivity: state.connectivity, issues: [], retryNow: vi.fn() }),
}));

import AppStatus from './AppStatus';

describe('AppStatus banner', () => {
  it('shows nothing while online', () => {
    state.connectivity = 'online';
    render(<MemoryRouter><AppStatus /></MemoryRouter>);
    expect(screen.queryByTestId('connectivity-banner')).toBeNull();
  });
  it('shows the offline banner with a retry button', () => {
    state.connectivity = 'offline';
    render(<MemoryRouter><AppStatus /></MemoryRouter>);
    expect(screen.getByTestId('connectivity-banner').textContent).toMatch(/offline/i);
    expect(screen.getByRole('button', { name: /retry now/i })).toBeTruthy();
  });
  it('shows the backend-down banner', () => {
    state.connectivity = 'backend-down';
    render(<MemoryRouter><AppStatus /></MemoryRouter>);
    expect(screen.getByTestId('connectivity-banner').textContent).toMatch(/cannot reach/i);
  });
});
