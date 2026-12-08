import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import PanelErrorBoundary from './PanelErrorBoundary';

let explode = true;
function Bomb() {
  if (explode) throw new Error('panel kaboom');
  return <p>panel fine</p>;
}

describe('PanelErrorBoundary', () => {
  beforeEach(() => {
    explode = true;
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('keeps siblings alive and offers "Reload this panel"', () => {
    render(
      <div>
        <p>sibling</p>
        <PanelErrorBoundary panel="insights rail"><Bomb /></PanelErrorBoundary>
      </div>,
    );
    expect(screen.getByText('sibling')).toBeTruthy();
    expect(screen.getByText(/insights rail hit a problem/i)).toBeTruthy();
    expect(screen.getByText('panel kaboom')).toBeTruthy();
    explode = false;
    fireEvent.click(screen.getByRole('button', { name: /reload this panel/i }));
    expect(screen.getByText('panel fine')).toBeTruthy();
  });

  it('recovers when the reset key changes', () => {
    const { rerender } = render(<PanelErrorBoundary panel="x" resetKey="1"><Bomb /></PanelErrorBoundary>);
    expect(screen.getByRole('alert')).toBeTruthy();
    explode = false;
    rerender(<PanelErrorBoundary panel="x" resetKey="2"><Bomb /></PanelErrorBoundary>);
    expect(screen.getByText('panel fine')).toBeTruthy();
  });
});
