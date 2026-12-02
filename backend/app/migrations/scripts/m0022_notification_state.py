"""
0022 — Today digest: dismissed/snoozed notifications and notification thresholds
================================================================================

Adds what BL-009 / BL-033 need to remember:

* table ``notification_states`` (key, dismissed_at, snooze_until): which notification keys the user
  dismissed or snoozed. The notifications themselves are computed from live data and not stored.
* ``activity_settings.stale_account_days`` (default 30), ``stale_opportunity_days`` (default 14) and
  ``due_soon_days`` (default 7): the thresholds behind the Today page and the notification bell.

Purely additive; nothing is backfilled except the column defaults, which give every existing
settings row the defaults above. Idempotent: an existing table or column is left alone (fresh
installs get both from the models).
"""
from sqlalchemy import text

from app.migrations.base import Migration

_COLUMNS = (
    ("stale_account_days", "INTEGER NOT NULL DEFAULT 30"),
    ("stale_opportunity_days", "INTEGER NOT NULL DEFAULT 14"),
    ("due_soon_days", "INTEGER NOT NULL DEFAULT 7"),
)


def up(conn) -> None:
    from app.models.notification_state import NotificationState

    NotificationState.__table__.create(bind=conn, checkfirst=True)
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(activity_settings)"))}
    if not existing:  # table missing: it is created from the model with these columns
        return
    for name, ddl in _COLUMNS:
        if name not in existing:
            conn.execute(text(f"ALTER TABLE activity_settings ADD COLUMN {name} {ddl}"))


MIGRATION = Migration(
    id="0022_notification_state",
    description="Add the notification_states table (dismissed/snoozed notifications) and the stale/due-soon thresholds on activity_settings",
    up=up,
)
