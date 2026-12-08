import '@testing-library/jest-dom/vitest';
import { useRef, useState } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { rowButtonProps } from '../utils/a11y';
import { useRovingTabindex } from '../hooks/useRovingTabindex';
import { useFocusTrap } from '../hooks/useFocusTrap';
import ModalDialog from '../components/common/ModalDialog';
import SkipLink from '../components/common/SkipLink';

function Dock() {
  const ref = useRef<HTMLElement>(null);
  useRovingTabindex(ref, '.stop');
  return (
    <>
      <button>before</button>
      <nav ref={ref} aria-label="dock">
        <a href="#a" className="stop">Home</a>
        <a href="#b" className="stop" aria-current="page">Notes</a>
        <button className="stop">Tools</button>
      </nav>
      <button>after</button>
    </>
  );
}

describe('rowButtonProps', () => {
  it('activates with click, Enter and Space, and is one tab stop', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    render(<div {...rowButtonProps(open)} aria-label="Row">text</div>);
    const row = screen.getByRole('button', { name: 'Row' });
    await user.tab();
    expect(row).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    await user.click(row);
    expect(open).toHaveBeenCalledTimes(3);
  });

  it('does not steal Enter from a nested button', async () => {
    const user = userEvent.setup();
    const open = vi.fn();
    const inner = vi.fn();
    render(<div {...rowButtonProps(open)} aria-label="Row"><button onClick={(e) => { e.stopPropagation(); inner(); }}>inner</button></div>);
    await user.tab();
    await user.tab();
    expect(screen.getByText('inner')).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(inner).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });
});

describe('roving tabindex (dock)', () => {
  it('is a single tab stop that starts on the current page', async () => {
    const user = userEvent.setup();
    render(<Dock />);
    await user.tab();
    expect(screen.getByText('before')).toHaveFocus();
    await user.tab();
    expect(screen.getByText('Notes')).toHaveFocus();
    await user.tab();
    expect(screen.getByText('after')).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByText('Notes')).toHaveFocus();
  });

  it('moves with the arrow keys, wraps, and remembers the last stop', async () => {
    const user = userEvent.setup();
    render(<Dock />);
    screen.getByText('Notes').focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByText('Tools')).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByText('Home')).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByText('Tools')).toHaveFocus();
    await user.keyboard('{Home}');
    expect(screen.getByText('Home')).toHaveFocus();
    await user.keyboard('{End}');
    await user.tab();
    expect(screen.getByText('after')).toHaveFocus();
    await user.tab({ shift: true });
    expect(screen.getByText('Tools')).toHaveFocus();
  });
});

describe('ModalDialog focus', () => {
  function Host() {
    const [open, setOpen] = useState(false);
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        {open && <ModalDialog title="Sure?" message="m" confirmLabel="Yes" cancelLabel="No" onConfirm={() => setOpen(false)} onCancel={() => setOpen(false)} />}
      </>
    );
  }

  it('moves focus in, traps Tab, and returns focus to the opener', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const opener = screen.getByText('Open');
    await user.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Sure?' });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    for (let i = 0; i < 8; i++) {
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    }
    await user.tab({ shift: true });
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
    await user.click(screen.getByText('No'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });

  it('closes with Escape and returns focus', async () => {
    const user = userEvent.setup();
    render(<Host />);
    const opener = screen.getByText('Open');
    await user.click(opener);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(opener).toHaveFocus();
  });
});

describe('useFocusTrap on a popover', () => {
  function Pop() {
    const [open, setOpen] = useState(false);
    const ref = useRef<HTMLDivElement>(null);
    useFocusTrap(ref, open);
    return (
      <>
        <button onClick={() => setOpen(true)}>Menu</button>
        {open && (
          <div ref={ref}>
            <button data-autofocus>One</button>
            <button onClick={() => setOpen(false)}>Two</button>
          </div>
        )}
      </>
    );
  }
  it('focuses [data-autofocus], wraps Tab and gives focus back', async () => {
    const user = userEvent.setup();
    render(<Pop />);
    await user.click(screen.getByText('Menu'));
    expect(screen.getByText('One')).toHaveFocus();
    await user.tab();
    expect(screen.getByText('Two')).toHaveFocus();
    await user.tab();
    expect(screen.getByText('One')).toHaveFocus();
    await user.click(screen.getByText('Two'));
    expect(screen.getByText('Menu')).toHaveFocus();
  });
});

describe('SkipLink', () => {
  it('is the first tab stop and moves focus to the page', async () => {
    const user = userEvent.setup();
    render(
      <>
        <SkipLink />
        <button>dock</button>
        <div className="bx-tabpage"><main><p>page</p></main></div>
      </>,
    );
    await user.tab();
    expect(screen.getByText('Skip to main content')).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(document.querySelector('main')).toHaveFocus();
  });
});
