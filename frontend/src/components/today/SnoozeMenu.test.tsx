import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { SnoozeMenu } from './TodayPage';

describe('SnoozeMenu', () => {
  it('opens a menu with 1 day and 1 week and reports the choice', () => {
    const onSnooze = vi.fn();
    render(<SnoozeMenu onSnooze={onSnooze} />);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
    fireEvent.click(screen.getByRole('menuitem', { name: '1 week' }));
    expect(onSnooze).toHaveBeenCalledWith(7);
    expect(screen.queryByRole('menu')).toBeNull();
  });
  it('closes with Escape', () => {
    render(<SnoozeMenu onSnooze={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Snooze' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
