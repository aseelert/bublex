import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import AiSendButton from './AiSendButton';

describe('AiSendButton', () => {
  it('is a submit button that sends the form, and is off while there is nothing to send', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const { rerender } = render(<form onSubmit={onSubmit}><AiSendButton disabled /></form>);
    const off = screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(off.type).toBe('submit');
    expect(off.disabled).toBe(true);
    rerender(<form onSubmit={onSubmit}><AiSendButton /></form>);
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('turns into Stop in the same place while the answer is written, and does not send the form', () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const onStop = vi.fn();
    render(<form onSubmit={onSubmit}><AiSendButton busy onStop={onStop} label="Send question" /></form>);
    expect(screen.queryByRole('button', { name: 'Send question' })).toBeNull();
    const stop = screen.getByRole('button', { name: 'Stop' }) as HTMLButtonElement;
    expect(stop.type).toBe('button');
    expect(stop.className).toContain('is-stop');
    expect(stop.getAttribute('data-testid')).toBe('ai-stop');
    fireEvent.click(stop);
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('cannot be clicked twice while the stop is on its way', () => {
    const onStop = vi.fn();
    render(<AiSendButton busy stopping onStop={onStop} stopLabel="Stop response" />);
    const stop = screen.getByRole('button', { name: 'Stop response' }) as HTMLButtonElement;
    expect(stop.disabled).toBe(true);
    fireEvent.click(stop);
    expect(onStop).not.toHaveBeenCalled();
  });

  it('without a way to stop it waits with the bubbles', () => {
    render(<AiSendButton busy label="Send question" />);
    const button = screen.getByRole('button', { name: 'Send question' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.className).toContain('is-busy');
  });
});
