import { describe, expect, it } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { confirmDialog } from './confirmDialog';

// The dialog host mounts itself on first use, like the undo toast.
describe('confirmDialog', () => {
  it('resolves true on confirm', async () => {
    let result: Promise<boolean>;
    act(() => { result = confirmDialog({ title: 'Delete?', message: 'Really?', confirmLabel: 'Delete' }); });
    await screen.findByText('Really?');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await expect(result!).resolves.toBe(true);
    await waitFor(() => expect(screen.queryByText('Really?')).toBeNull());
  });

  it('resolves false on cancel', async () => {
    let result: Promise<boolean>;
    act(() => { result = confirmDialog({ title: 'Delete?', message: 'Really?' }); });
    await screen.findByText('Really?');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await expect(result!).resolves.toBe(false);
  });
});
