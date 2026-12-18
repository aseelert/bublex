import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import LinkedInGate, { resetLinkedInEnabled, useLinkedInEnabled } from './LinkedInGate';

const getFeatureFlags = vi.fn();
vi.mock('../../services/api/admin.api', () => ({ getFeatureFlags: () => getFeatureFlags() }));
vi.mock('../common/TopNav', () => ({ default: () => <nav data-testid="topnav" /> }));

describe('useLinkedInEnabled', () => {
  beforeEach(() => {
    getFeatureFlags.mockReset();
    resetLinkedInEnabled();
  });

  it('is null while the flags load, then false when LinkedIn outreach is off', async () => {
    getFeatureFlags.mockResolvedValue([{ key: 'linkedin_outreach', enabled: false }]);
    const { result } = renderHook(() => useLinkedInEnabled());
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('is true when the flag is on, or missing from the answer', async () => {
    getFeatureFlags.mockResolvedValueOnce([{ key: 'linkedin_outreach', enabled: true }]);
    const a = renderHook(() => useLinkedInEnabled());
    await waitFor(() => expect(a.result.current).toBe(true));
    resetLinkedInEnabled();
    getFeatureFlags.mockResolvedValueOnce([]);
    const b = renderHook(() => useLinkedInEnabled());
    await waitFor(() => expect(b.result.current).toBe(true));
  });

  it('follows a change made in Settings', async () => {
    getFeatureFlags.mockResolvedValueOnce([{ key: 'linkedin_outreach', enabled: true }]).mockResolvedValueOnce([{ key: 'linkedin_outreach', enabled: false }]);
    const { result } = renderHook(() => useLinkedInEnabled());
    await waitFor(() => expect(result.current).toBe(true));
    window.dispatchEvent(new Event('feature-flags-changed'));
    await waitFor(() => expect(result.current).toBe(false));
  });
});

describe('LinkedInGate', () => {
  beforeEach(() => {
    getFeatureFlags.mockReset();
    resetLinkedInEnabled();
  });

  const page = (props: { page?: boolean } = {}) =>
    render(<MemoryRouter><LinkedInGate {...props}><p>the real page</p></LinkedInGate></MemoryRouter>);

  it('shows the notice and a link to the switch, and never mounts the page, while the flag is off', async () => {
    getFeatureFlags.mockResolvedValue([{ key: 'linkedin_outreach', enabled: false }]);
    page({ page: true });
    expect(await screen.findByTestId('linkedin-off')).toBeTruthy();
    expect(screen.getByText(/LinkedIn outreach is switched off/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open Settings/ }).getAttribute('href')).toBe('/settings?section=admin&anchor=features&feature=linkedin_outreach');
    expect(screen.getByTestId('topnav')).toBeTruthy();
    expect(screen.queryByText('the real page')).toBeNull();
  });

  it('shows neither the notice nor the page while the flags load', () => {
    getFeatureFlags.mockReturnValue(new Promise(() => {}));
    page();
    expect(screen.queryByTestId('linkedin-off')).toBeNull();
    expect(screen.queryByText('the real page')).toBeNull();
  });

  it('shows the page unchanged while the flag is on', async () => {
    getFeatureFlags.mockResolvedValue([{ key: 'linkedin_outreach', enabled: true }]);
    page();
    expect(await screen.findByText('the real page')).toBeTruthy();
    expect(screen.queryByTestId('linkedin-off')).toBeNull();
  });
});
