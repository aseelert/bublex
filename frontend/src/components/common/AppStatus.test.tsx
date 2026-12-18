import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const state = { connectivity: 'online' as 'online' | 'offline' | 'backend-down', issues: [] as unknown[] };
vi.mock('../../hooks/useAppHealth', () => ({
  useAppHealth: () => ({ connectivity: state.connectivity, issues: state.issues, retryNow: vi.fn() }),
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

describe('AppStatus chip leaves room', () => {
  it('sets the page flag while the chip shows and clears it on dismiss', () => {
    state.connectivity = 'online';
    state.issues = [{ key: 'ollama', level: 'error', label: 'Ollama is not running', detail: 'x' }];
    const { unmount } = render(<MemoryRouter><AppStatus /></MemoryRouter>);
    const root = document.documentElement;
    expect(root.getAttribute('data-service-chip')).toBe('on');
    expect(root.style.getPropertyValue('--service-chip-space')).toBe('56px');
    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    expect(root.hasAttribute('data-service-chip')).toBe(false);
    unmount();
    state.issues = [];
  });
  it('clears the flag when the component goes away', () => {
    state.issues = [{ key: 'ollama', level: 'error', label: 'Ollama is not running', detail: 'x' }];
    sessionStorage.clear();
    const { unmount } = render(<MemoryRouter><AppStatus /></MemoryRouter>);
    expect(document.documentElement.hasAttribute('data-service-chip')).toBe(true);
    unmount();
    expect(document.documentElement.hasAttribute('data-service-chip')).toBe(false);
    state.issues = [];
  });
});
