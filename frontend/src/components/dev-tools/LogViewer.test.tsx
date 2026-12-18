import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LogViewer } from './LogViewer';
import type { LogMessage } from '../../services/api';

const L = (level: string, message: string): LogMessage => ({ timestamp: '2026-12-18T09:15:02Z', level, logger: 'app.sync', message });
const LOGS = [L('INFO', '2026-12-18 10:15:02,100 - app.sync - INFO - Sync started'), L('ERROR', 'Could not read ledger.json'), L('DEBUG', 'tick')];
const view = (props: Partial<Parameters<typeof LogViewer>[0]> = {}) => render(
  <LogViewer id="backend" title="Backend log" subtitle="sub" live={false} liveLabel="Streaming" idleLabel="Not streaming"
    levels={['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']} logs={LOGS} loading={false} onClear={vi.fn()} filePrefix="x" emptyText="Nothing yet" {...props} />,
);

describe('LogViewer', () => {
  it('shows one line per message without the repeated time, logger and level', () => {
    view();
    const lines = screen.getAllByTestId('backend-logline');
    expect(lines).toHaveLength(3);
    expect(lines[0].textContent).toContain('Sync started');
    expect(lines[0].textContent).not.toContain('10:15:02,100');
    expect(screen.getByText('3 lines')).toBeTruthy();
  });

  it('filters by search and by level chips, with counts', () => {
    view();
    fireEvent.change(screen.getByLabelText('Search the backend log'), { target: { value: 'ledger' } });
    expect(screen.getAllByTestId('backend-logline')).toHaveLength(1);
    expect(screen.getByText('1 of 3 lines')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search the backend log'), { target: { value: '' } });
    const debug = screen.getByRole('button', { name: /^DEBUG 1/ });
    fireEvent.click(debug);
    expect(debug.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getAllByTestId('backend-logline')).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'All levels' }));
    expect(screen.getAllByTestId('backend-logline')).toHaveLength(3);
  });

  it('shows the bubbles while loading or waiting for live lines, and the empty text otherwise', () => {
    const { rerender } = view({ logs: [], loading: true });
    expect(screen.getByText(/Loading the latest lines/)).toBeTruthy();
    rerender(<LogViewer id="backend" title="Backend log" subtitle="sub" live liveLabel="Streaming" idleLabel="Not streaming" levels={['INFO']} logs={[]} loading={false} onClear={vi.fn()} filePrefix="x" emptyText="Nothing yet" />);
    expect(screen.getByTestId('backend-live').textContent).toBe('Streaming');
    rerender(<LogViewer id="backend" title="Backend log" subtitle="sub" live={false} liveLabel="Streaming" idleLabel="Not streaming" levels={['INFO']} logs={[]} loading={false} onClear={vi.fn()} filePrefix="x" emptyText="Nothing yet" />);
    expect(screen.getByText('Nothing yet')).toBeTruthy();
  });

  it('clears through the caller', () => {
    const onClear = vi.fn();
    view({ onClear });
    fireEvent.click(screen.getByRole('button', { name: /Clear$/ }));
    expect(onClear).toHaveBeenCalled();
  });
});
