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

function Trap({ label, active = true, children }: { label: string; active?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, active);
  return <div ref={ref} role="dialog" aria-label={label}>{children}</div>;
}
function View() {
  const [view, setView] = useState(false);
  const [edit, setEdit] = useState(false);
  const [codes, setCodes] = useState(false);
  return <>
    <button onClick={() => setView(true)}>Card</button>
    {view && <Trap label="Goal" active={!edit}>{!edit && <button onClick={() => setEdit(true)}>Edit</button>}<button onClick={() => setView(false)}>Close goal</button></Trap>}
    {edit && <Trap label="Edit goal"><button onClick={() => setEdit(false)}>Close edit</button><button onClick={() => { setEdit(false); setView(false); setCodes(true); }}>Codes</button></Trap>}
    {codes && <Trap label="Codes"><button onClick={() => setCodes(false)}>Close codes</button></Trap>}
  </>;
}

describe('useFocusTrap with a dialog opened from a dialog', () => {
  it('goes back to the first opener when both have closed', async () => {
    const user = userEvent.setup();
    render(<View />);
    for (const name of ['Card', 'Edit', 'Close edit', 'Close goal']) await user.click(screen.getByText(name));
    expect(screen.getByText('Card')).toHaveFocus();
  });
  it('goes back to the first opener when one dialog replaced the other', async () => {
    const user = userEvent.setup();
    render(<View />);
    for (const name of ['Card', 'Edit', 'Codes', 'Close codes']) await user.click(screen.getByText(name));
    expect(screen.getByText('Card')).toHaveFocus();
  });
});
