import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import FirstRunChecklist from './FirstRunChecklist';

vi.mock('../../../services/api/ai-settings.api', () => ({ checkOllamaStatus: vi.fn().mockResolvedValue({ connected: true, available_models: ['llama3'] }) }));
vi.mock('../../../services/api/starter.api', () => ({
  getStarters: vi.fn().mockResolvedValue({ is_empty: true, restore_enabled: true, templates: [{ id: 'example', name: 'Example', description: '', counts: {}, size_bytes: 1 }] }),
}));

const onNewNote = vi.fn();
const show = (accounts = 0, notes = 0) => render(<MemoryRouter><FirstRunChecklist accounts={accounts} notes={notes} onNewNote={onNewNote} /></MemoryRouter>);

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), clear: () => m.clear() });
});

describe('FirstRunChecklist', () => {
  it('shows progress, ticks the AI step and offers Example data', async () => {
    show();
    expect(screen.getByText('Getting started')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('1 of 5')).toBeTruthy());
    expect(screen.getByRole('link', { name: 'Load Example data' })).toBeTruthy();
  });
  it('asks for the account of the first note once there is one', async () => {
    show(1, 0);
    fireEvent.click(screen.getByRole('button', { name: 'New note' }));
    expect(onNewNote).toHaveBeenCalledOnce();
  });
  it('ticks MCP by hand and remembers it', async () => {
    show(1, 1);
    const box = await screen.findByRole('checkbox', { name: /Connect an MCP client/ });
    fireEvent.click(box);
    expect(JSON.parse(localStorage.getItem('bublex.onboarding')!).manual).toEqual(['mcp']);
  });
  it('dismisses for good', () => {
    const { container } = show();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss getting started' }));
    expect(container.textContent).toBe('');
    expect(JSON.parse(localStorage.getItem('bublex.onboarding')!).dismissed).toBe(true);
  });
});
