import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import PersonPicker from './PersonPicker';
import type { Person } from '../../types';

const person = (id: number, name: string, role?: string): Person =>
  ({ id, name, role: role ? { id: id * 10, name: role } : undefined, show_in_main_filter: true, created_at: '' }) as unknown as Person;

const PEOPLE = [person(1, 'Sam Miller', 'Sales'), person(2, 'Alex Seelert', 'Tech Sales'), person(3, 'Kim Dole', 'Sales'), person(4, 'Lee Ng', 'Manager')];

function Harness({ initial = [] as number[], onChange }: { initial?: number[]; onChange?: (ids: number[]) => void }) {
  const [ids, setIds] = useState<number[]>(initial);
  return (
    <PersonPicker
      persons={PEOPLE}
      selectedIds={ids}
      onChange={(next) => {
        setIds(next);
        onChange?.(next);
      }}
      label="Owner"
    />
  );
}

const openPopup = () => fireEvent.click(screen.getByRole('button', { name: /Owner: All people\. Choose/i }));

describe('PersonPicker', () => {
  it('opens a popup with search focused and lists everybody with their role', () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).toBeNull();
    openPopup();
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(within(dialog).getByRole('textbox'));
    expect(within(dialog).getAllByRole('option')).toHaveLength(4);
    expect(within(dialog).getAllByText('Tech Sales').length).toBeGreaterThan(0); // the row's role (and the role chip)
  });

  it('searches, filters by role and selects several people with chips and a count', () => {
    render(<Harness />);
    openPopup();
    const dialog = screen.getByRole('dialog');

    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'kim' } });
    expect(within(dialog).getAllByRole('option')).toHaveLength(1);
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: '' } });

    fireEvent.click(within(dialog).getByRole('button', { name: /^Sales/ })); // role chip (Sam + Kim)
    expect(within(dialog).getAllByRole('option')).toHaveLength(2);
    fireEvent.click(within(dialog).getByRole('button', { name: /Select all shown/i }));
    expect(within(dialog).getAllByRole('option', { selected: true })).toHaveLength(2);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    // two people: one chip each
    expect(screen.getByRole('button', { name: 'Remove Sam Miller' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove Kim Dole' })).toBeTruthy();

    // a third person turns the chips into "3 people"
    openPopupAgain();
    fireEvent.click(within(screen.getByRole('dialog')).getByText('Lee Ng'));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Done' }));
    expect(screen.getByText('3 people')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear 3 people' }));
    expect(screen.queryByText('3 people')).toBeNull();
  });

  it('removes one person with the x on a chip', () => {
    const seen: number[][] = [];
    render(<Harness initial={[1, 2]} onChange={(ids) => seen.push(ids)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Sam Miller' }));
    expect(seen).toEqual([[2]]);
  });

  it('types to search, moves with the arrow keys and toggles with Enter', () => {
    const seen: number[][] = [];
    render(<Harness onChange={(ids) => seen.push(ids)} />);
    openPopup();
    const input = within(screen.getByRole('dialog')).getByRole('textbox');
    fireEvent.change(input, { target: { value: 'sales' } }); // Alex (Tech Sales), Kim, Sam
    fireEvent.keyDown(input, { key: 'Enter' }); // first match
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(seen).toEqual([[2], [2, 3]]);
    fireEvent.keyDown(input, { key: 'Enter' }); // toggles the same row off again
    expect(seen[2]).toEqual([2]);
  });

  it('Esc closes the popup only, not the page behind', () => {
    let pageGotEscape = false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') pageGotEscape = true;
    };
    document.addEventListener('keydown', onKey);
    render(<Harness />);
    openPopup();
    fireEvent.keyDown(within(screen.getByRole('dialog')).getByRole('textbox'), { key: 'Escape' });
    document.removeEventListener('keydown', onKey);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(pageGotEscape).toBe(false);
  });

  it('shows an empty state with a way back', () => {
    render(<Harness />);
    openPopup();
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'zzz' } });
    expect(within(dialog).queryAllByRole('option')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear search' }));
    expect(within(dialog).getAllByRole('option')).toHaveLength(4);
  });
});

function openPopupAgain() {
  fireEvent.click(screen.getAllByRole('button', { name: /Owner: .*Change/i })[0]);
}
