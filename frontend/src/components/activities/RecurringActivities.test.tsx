import '@testing-library/jest-dom/vitest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import RecurringActivities from './RecurringActivities';
import type { Account } from '../../types';

const api = vi.hoisted(() => ({ list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn() }));
vi.mock('../../services/api/recurring-activities.api', () => ({
  getRecurringActivities: api.list, createRecurringActivity: api.create, updateRecurringActivity: api.update, deleteRecurringActivity: api.remove,
}));

const report = {
  id: 7, account_id: 1, title: 'Monthly report', description: null, recurrence_pattern: 'monthly', recurrence_day: 31,
  is_active: true, is_archived: false, next_generation_date: '2099-02-28',
};
const onClose = vi.fn();
const show = () => render(<RecurringActivities accounts={[{ id: 1, name: 'Acme Retail' } as Account]} includePrivate={false} accountId={1} onClose={onClose} />);

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue([report]);
  api.create.mockResolvedValue({});
  api.update.mockResolvedValue({});
});

describe('RecurringActivities', () => {
  it('lists what repeats with its rhythm and next date', async () => {
    show();
    expect(await screen.findByText('Monthly report')).toBeInTheDocument();
    expect(screen.getByText(/Every month on the 31st \(or the last day\)/)).toBeInTheDocument();
    expect(screen.getByText('Next: 28.02.2099')).toBeInTheDocument();
  });

  it('adds a weekly one on the weekday of the first date', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'New recurring activity' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Status call' } });
    fireEvent.change(screen.getByLabelText('First on'), { target: { value: '2099-01-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.create).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Status call', account_id: 1, recurrence_pattern: 'weekly', next_generation_date: '2099-01-31', recurrence_day: null,
    })));
  });

  it('keeps the 31st when only the title is edited', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Monthly report' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Report' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(7, { title: 'Report', description: null }));
  });

  it('refuses a first date that is over, and asks before typed text is lost', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'New recurring activity' }));
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Status call' } });
    fireEvent.change(screen.getByLabelText('First on'), { target: { value: '2020-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('must be after today');
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('dialog', { name: 'Unsaved changes' })).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('pauses one', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Pause Monthly report' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith(7, { is_active: false }));
  });
});
