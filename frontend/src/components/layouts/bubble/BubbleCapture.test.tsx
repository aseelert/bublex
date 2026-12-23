// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CaptureDialog } from './BubbleCapture';

afterEach(cleanup);
const esc = () => fireEvent.keyDown(window, { key: 'Escape' });

describe('CaptureDialog', () => {
  it('asks before Esc throws pasted text away', () => {
    const onClose = vi.fn();
    render(<CaptureDialog kind="email" accounts={[]} onClose={onClose} />);
    const text = screen.getByRole('textbox');
    fireEvent.change(text, { target: { value: 'From: Alex Morgan' } });
    esc();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('From: Alex Morgan');
    esc();
    fireEvent.click(screen.getByRole('button', { name: 'Discard changes' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('closes at once while it is empty', () => {
    const onClose = vi.fn();
    render(<CaptureDialog kind="email" accounts={[]} onClose={onClose} />);
    esc();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
