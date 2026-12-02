"""
0025 - Activities: "show in my calendar" toggle
=================================================

Adds ``action_items.include_in_calendar`` (``BOOLEAN NOT NULL DEFAULT 1``). When 0 the activity is left out
of the calendar feed and its single ``.ics`` download is refused; the due date keeps working everywhere else.

Backfill: every existing activity gets 1 (the column default), so nothing disappears from calendars that
already show it. Idempotent: an existing column is left alone (fresh installs get it from the model).
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(action_items)"))}
    if not existing:  # table missing: it is created from the model with this column
        return
    if "include_in_calendar" not in existing:
        conn.execute(text("ALTER TABLE action_items ADD COLUMN include_in_calendar BOOLEAN NOT NULL DEFAULT 1"))


MIGRATION = Migration(
    id="0025_activity_include_in_calendar",
    description="Add action_items.include_in_calendar (default true: existing activities stay in the calendar)",
    up=up,
)
