import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MondayTokenField, { tokenStatusText } from './MondayTokenField';

const api = vi.hoisted(() => ({ setMondayToken: vi.fn(), testMondayToken: vi.fn(), deleteMondayToken: vi.fn() }));
vi.mock('../../services/api', () => api);

const SECRET = 'eyJhbGciOiJIUzI1NiJ9.secret-token';

describe('MondayTokenField', () => {
  beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

  it('writes the status text', () => {
    expect(tokenStatusText(true, 'system credential store')).toBe('Token saved (system credential store)');
    expect(tokenStatusText(false, 'system credential store')).toBe('No token saved');
  });

  it('is never pre-filled and is a password field without autocomplete', () => {
    render(<MondayTokenField initial={{ token_set: true, token_stored_in: 'system credential store' }} />);
    const input = screen.getByLabelText('API token') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.type).toBe('password');
    expect(input.getAttribute('autocomplete')).toBe('off');
    expect(screen.getByText('Token saved (system credential store)')).toBeTruthy();
  });

  it('saves the token, clears the input and never shows the token', async () => {
    api.setMondayToken.mockResolvedValue({ token_set: true, stored_in: 'system credential store' });
    const { container } = render(<MondayTokenField initial={{ token_set: false, token_stored_in: 'system credential store' }} />);
    expect(screen.getByText('No token saved')).toBeTruthy();
    const input = screen.getByLabelText('API token') as HTMLInputElement;
    fireEvent.change(input, { target: { value: ` ${SECRET} ` } });
    fireEvent.click(screen.getByRole('button', { name: /save/i }));
    await waitFor(() => expect(screen.getByText('Token saved (system credential store)')).toBeTruthy());
    expect(api.setMondayToken).toHaveBeenCalledWith(SECRET);
    expect(input.value).toBe('');
    expect(container.textContent).not.toContain(SECRET);
  });

  it('shows the result of the test and of removing the token', async () => {
    api.testMondayToken.mockResolvedValue({ ok: false, error: 'monday.com did not accept the token (HTTPError).' });
    api.deleteMondayToken.mockResolvedValue({ token_set: false });
    render(<MondayTokenField initial={{ token_set: true, token_stored_in: 'system credential store' }} />);
    fireEvent.click(screen.getByRole('button', { name: /test/i }));
    await waitFor(() => expect(screen.getByText('monday.com did not accept the token (HTTPError).')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /remove/i }));
    await waitFor(() => expect(screen.getByText('No token saved')).toBeTruthy());
  });
});
