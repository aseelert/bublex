"""
Notification State Model
========================

One row per notification the user dismissed or snoozed (BL-009). The notifications themselves are
never stored: ``GET /api/notifications`` computes them from the live data on every request, and this
table only remembers what the user did with a notification key.

Fields:
    - key: stable notification key, for example ``activity:12:overdue:2026-10-01`` or
      ``account:5:stale:2026-08-30`` (unique). A state change in the data produces a new key, so a
      dismissed notification only comes back when it is genuinely new.
    - dismissed_at: when the user acted (naive UTC). Rows older than 90 days are pruned.
    - snooze_until: NULL = dismissed for good; a time = hidden until then, after that the
      notification is active again (naive UTC)

Related Files:
    - app/services/notifications.py: feed, dismiss, snooze, restore, pruning
    - app/api/notifications.py: REST endpoints
    - app/migrations/scripts/m0022_notification_state.py: creates the table on upgraded databases
"""
from sqlalchemy import Column, DateTime, Index, Integer, String

from app.database import Base


class NotificationState(Base):
    """A dismissed or snoozed notification key."""

    __tablename__ = "notification_states"
    __table_args__ = (Index("ix_notification_states_dismissed_at", "dismissed_at"),)

    id = Column(Integer, primary_key=True)
    key = Column(String(200), nullable=False, unique=True)
    dismissed_at = Column(DateTime, nullable=False)
    snooze_until = Column(DateTime, nullable=True)

    def __repr__(self):
        return f"<NotificationState(key='{self.key}', snooze_until={self.snooze_until})>"
