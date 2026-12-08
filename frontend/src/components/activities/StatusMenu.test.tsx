import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import StatusMenu from './StatusMenu';

describe('StatusMenu', () => {
  it('opens a menu with every state and changes the state with one click', () => {
    const onChange = vi.fn();
    render(<StatusMenu status="open" onChange={onChange} />);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Open/ }));
    expect(screen.getAllByRole('menuitem')).toHaveLength(4);
    fireEvent.click(screen.getByRole('menuitem', { name: /Completed/ }));
    expect(onChange).toHaveBeenCalledWith('completed');
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('does not call onChange for the current state and closes on Escape', () => {
    const onChange = vi.fn();
    render(<StatusMenu status="in_progress" onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /In progress/ }));
    fireEvent.click(screen.getByRole('menuitem', { name: /In progress/ }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /In progress/ }));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
