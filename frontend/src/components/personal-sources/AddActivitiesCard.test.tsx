import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import AddActivitiesCard from './AddActivitiesCard';

// These tests drive the component through a native <select>; BxSelect's own menu has its own tests (BxSelect.test.tsx).
vi.mock('../common/BxSelect', async (orig) => ({
  ...(await orig<typeof import('../common/BxSelect')>()),
  default: (p: import('react').SelectHTMLAttributes<HTMLSelectElement> & { triggerIcon?: unknown }) => {
    const { triggerIcon: _icon, ...rest } = p;
    return <select {...rest} />;
  },
}));


const api = vi.hoisted(() => ({ getAccounts: vi.fn(), importActivities: vi.fn() }));
vi.mock('../../services/api', () => api);

const row = (title: string) => ({ date: '2026-10-14', account: 'Acme Motors', matched: 'Acme Motors', type: 'workshop', outcome: 'held', title, problems: [], warnings: [] });

// Let the account names load so their state update happens inside act().
const renderCard = async () => { const r = render(<AddActivitiesCard />); await act(async () => {}); return r; };
const fill = (label: string, value: string) => fireEvent.change(screen.getByLabelText(new RegExp(`^${label}`)), { target: { value } });
const addOne = (title: string) => {
  fill('Title', title);
  fireEvent.click(screen.getByRole('button', { name: /add to list/i }));
};

describe('AddActivitiesCard', () => {
  beforeEach(() => {
    Object.values(api).forEach((f) => f.mockReset());
    api.getAccounts.mockResolvedValue([{ name: 'Acme Motors' }, { name: 'General Activities' }, { name: 'Globex' }]);
  });

  it('starts in Form mode with an accessible mode switch', async () => {
    await renderCard();
    const group = screen.getByRole('group', { name: /how to add activities/i });
    const form = within(group).getByRole('button', { name: 'Form' });
    const json = within(group).getByRole('button', { name: 'Paste JSON' });
    expect(form.getAttribute('aria-pressed')).toBe('true');
    expect(json.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByLabelText('Activities as JSON')).toBeNull();
    expect(screen.queryByText('Copy prompt for Copilot')).toBeNull();
    fireEvent.click(json);
    expect(json.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByLabelText('Activities as JSON')).toBeTruthy();
    expect(screen.getByText('Copy prompt for Copilot')).toBeTruthy();
  });

  it('defaults the date to today and offers the account names (without General Activities)', async () => {
    const { container } = await renderCard();
    const date = screen.getByLabelText(/^Date/) as HTMLInputElement;
    expect(date.type).toBe('date');
    expect(date.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await waitFor(() => expect(container.querySelectorAll('#act-account-names option')).toHaveLength(2));
    expect((screen.getByLabelText(/^Account/) as HTMLInputElement).getAttribute('list')).toBe('act-account-names');
    expect(screen.getByRole('option', { name: 'next step' })).toBeTruthy();
  });

  it('still works with free text when the accounts cannot be loaded', async () => {
    api.getAccounts.mockRejectedValue(new Error('down'));
    await renderCard();
    fill('Account', 'Unknown Co');
    addOne('Intro call');
    expect(screen.getByRole('list', { name: /activities to import/i }).textContent).toContain('Unknown Co');
  });

  it('validates: Add is disabled until account and title are set, errors show next to the fields', async () => {
    await renderCard();
    const add = screen.getByRole('button', { name: /add to list/i }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fill('Account', 'x');
    fill('Account', '');
    expect(screen.getByText('Account is missing')).toBeTruthy();
    fill('Account', 'Acme Motors');
    fill('Title', 'Workshop');
    expect(add.disabled).toBe(false);
    fill('Date', '');
    expect(screen.getByText('Date must be YYYY-MM-DD')).toBeTruthy();
    expect(add.disabled).toBe(true);
  });

  it('shows due only for open / next step and rejects a due before the date', async () => {
    await renderCard();
    expect(screen.queryByLabelText(/^Due/)).toBeNull();
    fill('Outcome', 'next_step');
    fill('Date', '2026-10-14');
    fill('Account', 'Acme Motors');
    fill('Title', 'PoC kickoff');
    fill('Due', '2026-10-10');
    expect(screen.getByText('Due cannot be before the date')).toBeTruthy();
    expect((screen.getByRole('button', { name: /add to list/i }) as HTMLButtonElement).disabled).toBe(true);
    fill('Due', '2026-10-20');
    expect((screen.getByRole('button', { name: /add to list/i }) as HTMLButtonElement).disabled).toBe(false);
    fill('Outcome', 'held');
    expect(screen.queryByLabelText(/^Due/)).toBeNull();
  });

  it('adds and removes entries; keeps date, account and type, clears title and notes', async () => {
    await renderCard();
    fill('Date', '2026-10-14');
    fill('Account', 'Acme Motors');
    fill('Type', 'workshop');
    fill('Notes', 'scope agreed');
    addOne('CDC workshop');
    addOne('Follow-up demo');
    const list = screen.getByRole('list', { name: /activities to import/i });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    expect(list.textContent).toContain('2026-10-14·Acme Motors·CDC workshop');
    expect((screen.getByLabelText(/^Title/) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/^Notes/) as HTMLTextAreaElement).value).toBe('');
    expect((screen.getByLabelText(/^Account/) as HTMLInputElement).value).toBe('Acme Motors');
    expect((screen.getByLabelText(/^Type/) as HTMLSelectElement).value).toBe('workshop');
    expect((screen.getByLabelText(/^Date/) as HTMLInputElement).value).toBe('2026-10-14');
    fireEvent.click(screen.getByRole('button', { name: 'Remove 2026-10-14 CDC workshop' }));
    expect(within(list).getAllByRole('listitem')).toHaveLength(1);
    expect(list.textContent).not.toContain('CDC workshop');
  });

  it('Preview sends the entries as JSON with dry_run true; Import sends dry_run false and clears the list', async () => {
    await renderCard();
    const preview = screen.getByRole('button', { name: /preview/i }) as HTMLButtonElement;
    expect(preview.disabled).toBe(true);
    fill('Date', '2026-10-14');
    fill('Account', 'Acme Motors');
    fill('Type', 'workshop');
    fill('Notes', 'scope agreed');
    addOne('CDC workshop');
    const sent = [{ date: '2026-10-14', account: 'Acme Motors', title: 'CDC workshop', type: 'workshop', outcome: 'held', notes: 'scope agreed' }];

    api.importActivities.mockResolvedValueOnce({ ok: true, dry_run: true, rows: [row('CDC workshop')], imported: 1, rejected: 0, ignored: ['themes', 'needs_result'] });
    fireEvent.click(preview);
    await waitFor(() => expect(screen.getByRole('table')).toBeTruthy());
    expect(screen.getByText('Not used from your JSON: themes, needs_result.')).toBeTruthy();
    expect(api.importActivities).toHaveBeenCalledWith(JSON.stringify(sent), true);
    expect(JSON.parse(api.importActivities.mock.calls[0][0])).toEqual(sent);

    api.importActivities.mockResolvedValueOnce({ ok: true, dry_run: false, rows: [row('CDC workshop')], imported: 1, rejected: 0, created: { notes: 1 }, updated: {} });
    fireEvent.click(screen.getByRole('button', { name: /import 1/i }));
    await waitFor(() => expect(screen.getByText(/Imported 1 · new 1 · updated 0/)).toBeTruthy());
    expect(api.importActivities).toHaveBeenLastCalledWith(JSON.stringify(sent), false);
    expect(screen.queryByRole('list', { name: /activities to import/i })).toBeNull();
  });

  it('keeps the list when the preview reports a problem', async () => {
    api.importActivities.mockResolvedValue({ ok: true, dry_run: true, rows: [{ ...row('X'), matched: null, problems: ["no Bublex account matches 'Nope'"] }], imported: 0, rejected: 1 });
    await renderCard();
    fill('Account', 'Nope');
    addOne('X');
    fireEvent.click(screen.getByRole('button', { name: /preview/i }));
    await waitFor(() => expect(screen.getByText("no Bublex account matches 'Nope'")).toBeTruthy());
    expect((screen.getByRole('button', { name: /^import/i }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('list', { name: /activities to import/i })).toBeTruthy();
  });

  it('JSON mode still previews and imports the pasted text', async () => {
    await renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Paste JSON' }));
    const text = '[{"date": "2026-10-14", "account": "Acme Motors", "title": "Pasted"}]';
    fireEvent.change(screen.getByLabelText('Activities as JSON'), { target: { value: text } });
    api.importActivities.mockResolvedValueOnce({ ok: true, dry_run: true, rows: [row('Pasted')], imported: 1, rejected: 0 });
    fireEvent.click(screen.getByRole('button', { name: /preview/i }));
    await waitFor(() => expect(screen.getByText('Pasted')).toBeTruthy());
    expect(api.importActivities).toHaveBeenCalledWith(text, true);
    api.importActivities.mockResolvedValueOnce({ ok: true, dry_run: false, rows: [row('Pasted')], imported: 1, rejected: 0, created: {}, updated: { notes: 1 } });
    fireEvent.click(screen.getByRole('button', { name: /import 1/i }));
    await waitFor(() => expect(screen.getByText(/Imported 1 · new 0 · updated 1/)).toBeTruthy());
    expect(api.importActivities).toHaveBeenLastCalledWith(text, false);
    expect((screen.getByLabelText('Activities as JSON') as HTMLTextAreaElement).value).toBe(text);
  });

  it('JSON mode copies the Copilot prompt with the account names', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await renderCard();
    fireEvent.click(screen.getByRole('button', { name: 'Paste JSON' }));
    fireEvent.click(screen.getByRole('button', { name: /copy prompt for copilot/i }));
    await waitFor(() => expect(screen.getByText('Prompt copied')).toBeTruthy());
    expect(writeText.mock.calls[0][0]).toContain('Acme Motors, Globex');
    expect(writeText.mock.calls[0][0]).not.toContain('General Activities');
  });
});
