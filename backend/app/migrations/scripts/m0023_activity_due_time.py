"""
0023 — Activities: optional due time and end time
=================================================

Adds ``action_items.due_time`` and ``action_items.due_end_time`` (nullable ``TIME``). An activity with
only ``due_date`` stays a whole-day entry exactly as before; with ``due_time`` (and optionally
``due_end_time``) the calendar export writes a timed event.

Purely additive. Nothing is backfilled: every existing activity keeps NULL in both columns. Idempotent:
an existing column is left alone (fresh installs get both from the model).
"""
from sqlalchemy import text

from app.migrations.base import Migration

_COLUMNS = ("due_time", "due_end_time")


def up(conn) -> None:
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(action_items)"))}
    if not existing:  # table missing: it is created from the model with these columns
        return
    for name in _COLUMNS:
        if name not in existing:
            conn.execute(text(f"ALTER TABLE action_items ADD COLUMN {name} TIME"))


MIGRATION = Migration(
    id="0023_activity_due_time",
    description="Add the optional action_items.due_time and due_end_time columns (timed calendar entries)",
    up=up,
)
