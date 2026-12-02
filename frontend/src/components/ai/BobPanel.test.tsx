import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const saveAgentProvider = vi.fn();
vi.mock('../../services/api/agent.api', () => ({
  getBobStatus: vi.fn().mockResolvedValue({ installed: true, path: '/bin/bob', version: '2.1.0', has_key: false, expires_at: null, days_left: null, key_expired: false, mcp_servers: [], workspace: { installed: false, allowed: 0, disabled: 0, url: null, path: '' } }),
  installBobMcp: vi.fn(),
  checkBob: vi.fn(),
  saveAgentProvider: (...a: unknown[]) => saveAgentProvider(...a),
}));

import BobPanel from './BobPanel';

const KEY_FILE = JSON.stringify({ name: 'k', apikey: 'k'.repeat(40), expiresAt: '2027-02-05T23:00:00Z' });
const file = (text: string, name = 'key.json') => new File([text], name, { type: 'application/json' });

beforeEach(() => { saveAgentProvider.mockReset().mockResolvedValue({}); });

describe('BobPanel key import', () => {
  it('has a real file input inside the label, so a click opens the picker without a script click', () => {
    render(<BobPanel onChanged={() => {}} />);
    const input = screen.getByLabelText('Bob key file') as HTMLInputElement;
    expect(input.type).toBe('file');
    expect(input.closest('label')?.textContent).toContain('Import key file');
  });

  it('imports a chosen key file and stores key and expiry', async () => {
    const onChanged = vi.fn();
    render(<BobPanel onChanged={onChanged} />);
    fireEvent.change(screen.getByLabelText('Bob key file'), { target: { files: [file(KEY_FILE)] } });
    await waitFor(() => expect(saveAgentProvider).toHaveBeenCalled());
    expect(saveAgentProvider.mock.calls[0][0]).toMatchObject({ kind: 'bob', api_key: 'k'.repeat(40), expires_at: '2027-02-05T23:00:00Z' });
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('says so when the file is not a Bob key file', async () => {
    render(<BobPanel onChanged={() => {}} />);
    fireEvent.change(screen.getByLabelText('Bob key file'), { target: { files: [file('{"hello":1}')] } });
    expect(await screen.findByText(/does not look like a Bob key file/)).toBeTruthy();
    expect(saveAgentProvider).not.toHaveBeenCalled();
  });

  it('imports a file dropped on the card', async () => {
    const { container } = render(<BobPanel onChanged={() => {}} />);
    fireEvent.drop(container.firstElementChild as Element, { dataTransfer: { files: [file(KEY_FILE)], types: ['Files'] } });
    await waitFor(() => expect(saveAgentProvider).toHaveBeenCalled());
  });

  it('recognises the whole file text pasted into the key field', async () => {
    render(<BobPanel onChanged={() => {}} />);
    const field = screen.getByPlaceholderText('Bob API key') as HTMLInputElement;
    fireEvent.change(field, { target: { value: KEY_FILE } });
    expect(field.value).toBe('k'.repeat(40));
    expect((screen.getByPlaceholderText('expires (optional)') as HTMLInputElement).value).toBe('2027-02-05T23:00:00Z');
    expect(await screen.findByText(/Key file recognised/)).toBeTruthy();
  });
});
