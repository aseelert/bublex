import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import CompactNoteCard from './CompactNoteCard';
import type { Note } from '../../types';

vi.mock('../../services/api', () => ({ getActionItems: vi.fn().mockResolvedValue([]) }));

const note = {
  id: 9001, account_id: 1, title: 'Kickoff with Acme Retail', content: 'Agenda', position: 0,
  meeting_type: 'customer', location_visited: false,
  created_at: '2026-03-01T10:00:00Z', updated_at: '2026-03-01T10:00:00Z',
} as Note;

describe('CompactNoteCard', () => {
  it('selects the note on click and with Enter', async () => {
    const onClick = vi.fn();
    const { container } = render(<CompactNoteCard note={note} isSelected={false} onClick={onClick} />);
    await act(async () => {});
    expect(container.querySelector('.is-selected')).toBeNull();
    const row = screen.getByRole('button', { name: /^Kickoff with Acme Retail/ });
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('pins without opening the note', async () => {
    const onClick = vi.fn();
    const onTogglePin = vi.fn();
    const { rerender } = render(<CompactNoteCard note={note} isSelected={false} onClick={onClick} onTogglePin={onTogglePin} />);
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Pin Kickoff with Acme Retail' }));
    expect(onTogglePin).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
    rerender(<CompactNoteCard note={{ ...note, is_pinned: true }} isSelected={false} onClick={onClick} onTogglePin={onTogglePin} />);
    expect(screen.getByRole('button', { name: 'Unpin Kickoff with Acme Retail' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('marks the selected note', async () => {
    const { container } = render(<CompactNoteCard note={note} isSelected onClick={vi.fn()} />);
    await act(async () => {});
    expect(container.querySelector('.note-card.is-selected')).not.toBeNull();
  });
});
