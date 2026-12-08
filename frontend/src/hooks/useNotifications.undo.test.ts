import { beforeEach, describe, expect, it, vi } from 'vitest';

const showUndoToast = vi.fn();
const dismissAllNotifications = vi.fn();
const restoreNotifications = vi.fn();
vi.mock('../components/common/UndoToast', () => ({ showUndoToast: (o: unknown) => showUndoToast(o) }));
vi.mock('../services/api/action-items.api', () => ({ updateActionItem: vi.fn() }));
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
