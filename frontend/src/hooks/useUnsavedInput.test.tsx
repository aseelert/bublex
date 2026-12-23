import '@testing-library/jest-dom/vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SmartTextarea from '../components/common/SmartTextarea';
import { useFocusTrap } from './useFocusTrap';
import { mayLeave, useUnsavedForm } from './useUnsavedInput';

afterEach(cleanup);

function Form() {
  const [id, setId] = useState<number | null>(null);
  const [name, setName] = useState('');
  useUnsavedForm(id, name);
  return id === null
    ? <button onClick={() => { setId(1); setName('Alex Morgan'); }}>Edit</button>
    : <><input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} /><button onClick={() => setId(null)}>Cancel</button></>;
}

describe('mayLeave', () => {
  it('asks only while a form differs from what it opened with', async () => {
    const user = userEvent.setup();
    render(<Form />);
    await user.click(screen.getByText('Edit'));
    expect(await mayLeave()).toBe(true);
    await user.type(screen.getByLabelText('Name'), '!');
    let answer: Promise<boolean>;
    act(() => { answer = mayLeave(); });
    await user.click(await screen.findByText('Keep editing'));
    expect(await answer!).toBe(false);
    act(() => { answer = mayLeave(); });
    await user.click(await screen.findByText('Discard changes'));
    expect(await answer!).toBe(true);
    await user.click(screen.getByText('Cancel'));
    expect(await mayLeave()).toBe(true);
  });
});

function Box({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref);
  return <div ref={ref}><button onClick={onClose}>Close</button><input autoFocus aria-label="Title" /></div>;
}
function Opener() {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>New goal</button>{open && <Box onClose={() => setOpen(false)} />}</>;
}

describe('useFocusTrap with a field that takes the focus itself', () => {
  it.each([['', false], [' in StrictMode', true]])('keeps the field and gives the focus back%s', async (_, strict) => {
    const user = userEvent.setup();
    render(strict ? <StrictMode><Opener /></StrictMode> : <Opener />);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByLabelText('Title')).toHaveFocus();
    await user.click(screen.getByText('Close'));
    expect(screen.getByText('New goal')).toHaveFocus();
  });
});

describe('SmartTextarea', () => {
  it('does not move the page while a button is pressed', async () => {
    const user = userEvent.setup();
    render(<><SmartTextarea aria-label="Prompt" value="" onChange={vi.fn()} /><button>Save</button></>);
    await user.click(screen.getByLabelText('Prompt'));
    await user.pointer({ keys: '[MouseLeft>]', target: screen.getByText('Save') });
    expect(screen.getByLabelText('Prompt')).not.toHaveFocus();
    expect(screen.getByRole('note')).toBeInTheDocument();
    await user.pointer({ keys: '[/MouseLeft]' });
    await waitFor(() => expect(screen.queryByRole('note')).toBeNull());
  });
});
