"""
0009 — archive activities
=========================

Activities (``action_items``) can be archived like notes: hidden from lists, the board and
counts, but kept and restorable. Adds

* ``action_items.is_archived`` (BOOLEAN, default 0) and ``action_items.archived_at`` (DATETIME, NULL)
* ``recurring_action_items.is_archived`` (BOOLEAN, default 0): an archived template stops generating
  new activities, while the activities it already generated stay untouched

Both are additive; existing rows become "not archived". Idempotent (a column or index that
already exists is skipped), and a missing table is ignored (fresh installs get the columns
from the model).
"""
from sqlalchemy import text

from app.migrations.base import Migration


def _columns(conn, table: str) -> set:
    return {row[1] for row in conn.execute(text(f"PRAGMA table_info({table})"))}


def _add_column(conn, table: str, column: str, ddl: str) -> None:
    cols = _columns(conn, table)
    if cols and column not in cols:
        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}"))


def up(conn) -> None:
    for table in ("action_items", "recurring_action_items"):
        if not _columns(conn, table):
            continue
        _add_column(conn, table, "is_archived", "BOOLEAN DEFAULT 0 NOT NULL")
        conn.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table}_is_archived ON {table} (is_archived)"))
    _add_column(conn, "action_items", "archived_at", "DATETIME")


MIGRATION = Migration(
    id="0009_archive_activities",
    description="Add is_archived/archived_at to action_items and is_archived to recurring_action_items (existing rows stay active)",
    up=up,
)
