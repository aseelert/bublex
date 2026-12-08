import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useRef } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useListHotkeys } from './useListHotkeys';
import { resetHotkeys } from '../utils/hotkeys/registry';

afterEach(() => resetHotkeys());

function List({ onOpen, onEdit }: { onOpen: (id: number) => void; onEdit: (id: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useListHotkeys(ref, { label: 'notes', onOpen, onEdit });
  return (
    <>
      <button>outside</button>
      <div ref={ref} tabIndex={-1} data-hotkey-list aria-label="Notes">
        {[1, 2, 3].map((id) => <div key={id} data-hotkey-item data-item-id={id}>Note {id}</div>)}
      </div>
    </>
  );
}

describe('list shortcuts', () => {
  it('j / k move, Enter opens, e edits, only while the list has the focus', async () => {
    const user = userEvent.setup();
    const open = vi.fn(); const edit = vi.fn();
    render(<List onOpen={open} onEdit={edit} />);
    screen.getByRole('button', { name: 'outside' }).focus();
    await user.keyboard('j');
    expect(document.querySelector('[data-hotkey-current]')).toBeNull();
    (screen.getByLabelText('Notes') as HTMLElement).focus();
    await user.keyboard('j');
    expect(screen.getByText('Note 1')).toHaveAttribute('data-hotkey-current', 'true');
    await user.keyboard('jj');
    expect(screen.getByText('Note 3')).toHaveAttribute('data-hotkey-current', 'true');
    await user.keyboard('k');
    expect(screen.getByText('Note 2')).toHaveAttribute('data-hotkey-current', 'true');
    await user.keyboard('{Enter}');
    expect(open).toHaveBeenCalledWith(2);
    await user.keyboard('e');
    expect(edit).toHaveBeenCalledWith(2);
  });
});
