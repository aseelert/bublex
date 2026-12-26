import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { installSuggestTab, suggestionFromPlaceholder } from './suggestTab';

function Field({ start = '', ...rest }: { start?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  const [value, setValue] = useState(start);
  return <><input aria-label="f" value={value} onChange={(e) => setValue(e.target.value)} {...rest} /><output>{value}</output></>;
}

let stop: () => void;
beforeEach(() => { stop = installSuggestTab(); });
afterEach(() => { stop(); cleanup(); });

const field = () => { const el = screen.getByLabelText('f') as HTMLInputElement; el.focus(); return el; };
/** true when Tab was left to the browser (the focus moves on) */
const tab = (el: HTMLElement, init = {}) => fireEvent.keyDown(el, { key: 'Tab', ...init });

describe('suggestionFromPlaceholder', () => {
  it.each([
    ['e.g. Weekly status call', 'Weekly status call'],
    ['e.g., Defense', 'Defense'],
    ['For example: backup script', 'backup script'],
    ['Title, e.g. Renewal 2027', 'Renewal 2027'],
    ['Product name (e.g. Nimbus Orchestrate)', 'Nimbus Orchestrate'],
    ['http://localhost:11434', 'http://localhost:11434'],
  ])('%s', (placeholder, text) => expect(suggestionFromPlaceholder(placeholder)).toBe(text));
});

describe('Tab in a field with suggested text', () => {
  it('writes the suggestion so that React sees it, then moves on', () => {
    render(<Field placeholder="e.g. Skills" data-suggest />);
    const el = field();
    expect(tab(el)).toBe(false);
    expect(el.value).toBe('Skills');
    expect(screen.getByRole('status').textContent).toBe('Skills');
    expect(tab(el)).toBe(true);
  });
  it('prefers the given text over the placeholder', () => {
    render(<Field placeholder="Follow up: make it short" data-suggest="Make it short" />);
    tab(field());
    expect(field().value).toBe('Make it short');
  });
  it('lets a cleared field go, and offers the text again after coming back', () => {
    render(<Field placeholder="e.g. Skills" data-suggest />);
    const el = field();
    tab(el);
    fireEvent.change(el, { target: { value: '' } });
    expect(tab(el)).toBe(true);
    el.blur();
    expect(tab(field())).toBe(false);
  });
  it('leaves Shift+Tab, filled fields and fields without a suggestion alone', () => {
    render(<Field placeholder="e.g. Skills" data-suggest />);
    expect(tab(field(), { shiftKey: true })).toBe(true);
    cleanup();
    render(<Field start="Mine" placeholder="e.g. Skills" data-suggest />);
    expect(tab(field())).toBe(true);
    expect(field().value).toBe('Mine');
    cleanup();
    render(<Field placeholder="Full name" />);
    expect(tab(field())).toBe(true);
    expect(field().value).toBe('');
  });
  it('does not move the focus in a dialog that traps it', () => {
    const trap = vi.fn();
    render(<div onKeyDown={trap}><Field placeholder="e.g. Skills" data-suggest /></div>);
    tab(field());
    expect(trap).not.toHaveBeenCalled();
  });
});
