import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AppErrorBoundary from './AppErrorBoundary';

function Bomb({ explode }: { explode: boolean }) {
  if (explode) throw new Error('kaboom');
  return <p>all good</p>;
}

describe('AppErrorBoundary', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders children when nothing fails', () => {
    render(<AppErrorBoundary><Bomb explode={false} /></AppErrorBoundary>);
    expect(screen.getByText('all good')).toBeTruthy();
  });

  it('shows a recoverable screen with the message instead of a blank page', () => {
    render(<AppErrorBoundary area="this page"><Bomb explode /></AppErrorBoundary>);
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('kaboom')).toBeTruthy();
    expect(screen.getByRole('button', { name: /reload/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /copy details/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /start page/i })).toBeTruthy();
  });

  it('recovers when the reset key changes (navigating away)', () => {
    const { rerender } = render(<AppErrorBoundary resetKey="/a"><Bomb explode /></AppErrorBoundary>);
    expect(screen.getByRole('alert')).toBeTruthy();
    rerender(<AppErrorBoundary resetKey="/b"><Bomb explode={false} /></AppErrorBoundary>);
    expect(screen.getByText('all good')).toBeTruthy();
  });

  it('Try again re-renders the children', () => {
    let explode = true;
    function Flaky() { return <Bomb explode={explode} />; }
    render(<AppErrorBoundary><Flaky /></AppErrorBoundary>);
    explode = false;
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    expect(screen.getByText('all good')).toBeTruthy();
  });

  it('copies a report to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<AppErrorBoundary><Bomb explode /></AppErrorBoundary>);
    fireEvent.click(screen.getByRole('button', { name: /copy details/i }));
    await screen.findByRole('button', { name: /copied/i });
    expect(writeText).toHaveBeenCalledOnce();
    expect(writeText.mock.calls[0][0]).toContain('Message: kaboom');
  });
});
