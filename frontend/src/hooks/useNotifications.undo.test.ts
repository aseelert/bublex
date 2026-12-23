import { beforeEach, describe, expect, it, vi } from 'vitest';

const showUndoToast = vi.fn();
const dismissAllNotifications = vi.fn();
const restoreNotifications = vi.fn();
const updateActionItem = vi.fn();
vi.mock('../components/common/UndoToast', () => ({ showUndoToast: (o: unknown) => showUndoToast(o) }));
vi.mock('../services/api/action-items.api', () => ({
  getActionItem: vi.fn().mockResolvedValue({ status: 'in_progress', title: 'Call Priya Nair' }),
  updateActionItem: (...a: unknown[]) => updateActionItem(...a),
}));
vi.mock('../services/api/notifications.api', () => ({
  dismissAllNotifications: (...a: unknown[]) => dismissAllNotifications(...a),
  dismissNotifications: vi.fn(),
  getNotifications: vi.fn().mockResolvedValue({ notifications: [], counts: { active: 0, attention: 0, snoozed: 0, dismissed: 0, by_kind: {} } }),
  restoreNotifications: (...a: unknown[]) => restoreNotifications(...a),
  snoozeNotifications: vi.fn(),
}));

import { notificationActions } from './useNotifications';

describe('Dismiss all', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restoreNotifications.mockResolvedValue({ restored: 2, keys: [] });
  });

  it('offers an Undo toast that restores exactly the dismissed keys', async () => {
    dismissAllNotifications.mockResolvedValue({ dismissed: 2, keys: ['a', 'b'] });
    await notificationActions.dismissAll();
    expect(showUndoToast).toHaveBeenCalledTimes(1);
    const toast = showUndoToast.mock.calls[0][0] as { message: string; onUndo: () => Promise<void> };
    expect(toast.message).toBe('Dismissed 2 notifications');
    await toast.onUndo();
    expect(restoreNotifications).toHaveBeenCalledWith(['a', 'b']);
  });

  it('shows no toast when nothing was dismissed', async () => {
    dismissAllNotifications.mockResolvedValue({ dismissed: 0, keys: [] });
    await notificationActions.dismissAll();
    expect(showUndoToast).not.toHaveBeenCalled();
  });
});

describe('Done on Today', () => {
  beforeEach(() => { vi.clearAllMocks(); });

  it('offers Undo that puts the status back, without the title of a possibly masked activity', async () => {
    updateActionItem.mockResolvedValueOnce({ updated_at: '2026-12-20T10:00:00' });
    await notificationActions.completeActivity(7);
    expect(updateActionItem).toHaveBeenCalledWith(7, { status: 'completed' });
    const toast = showUndoToast.mock.calls[0][0] as { message: string; onUndo: () => Promise<void> };
    expect(toast.message).not.toContain('Priya');
    await toast.onUndo();
    expect(updateActionItem).toHaveBeenLastCalledWith(7, { status: 'in_progress', expected_updated_at: '2026-12-20T10:00:00' });
  });

  it('offers no Undo when it could not be saved', async () => {
    updateActionItem.mockRejectedValueOnce(new Error('offline'));
    await notificationActions.completeActivity(7);
    expect(showUndoToast).not.toHaveBeenCalled();
  });
});
