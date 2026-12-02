"""
0010 — auto-archive completed activities
========================================

Adds the columns and the settings table behind automatic archiving of old completed activities:

* ``action_items.completed_at`` (DATETIME, NULL): when the status last became ``completed``
* ``action_items.archived_by`` (VARCHAR, NULL): ``'user'`` or ``'auto'``
* ``action_items.auto_archive_exempt`` (BOOLEAN, default 0): set when an auto-archived item is restored
* table ``activity_settings`` (singleton row id=1, created lazily with the defaults: on, 90 days)

Backfill: no completion date was ever stored, so ``completed_at`` for existing
completed rows (the ORM stores the enum name ``COMPLETED``; matched case-insensitively) is copied from ``updated_at`` (the last edit, the best available proxy).
Rows that are already archived get ``archived_by = 'user'``: nothing archived before this
migration was archived automatically, so the job and "Restore all auto-archived" never touch them.

Idempotent: a column or table that already exists is skipped and the backfills only fill
NULLs, so a re-run changes nothing. A missing ``action_items`` table is ignored (fresh
installs get everything from the models).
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
    if _columns(conn, "action_items"):
        _add_column(conn, "action_items", "completed_at", "DATETIME")
        _add_column(conn, "action_items", "archived_by", "VARCHAR(10)")
        _add_column(conn, "action_items", "auto_archive_exempt", "BOOLEAN DEFAULT 0 NOT NULL")
        conn.execute(text(
            "UPDATE action_items SET completed_at = updated_at WHERE UPPER(status) = 'COMPLETED' AND completed_at IS NULL"
        ))
        conn.execute(text(
            "UPDATE action_items SET archived_by = 'user' WHERE is_archived = 1 AND archived_by IS NULL"
        ))
    conn.execute(text(
        """
        CREATE TABLE IF NOT EXISTS activity_settings (
            id INTEGER NOT NULL PRIMARY KEY,
            auto_archive_enabled BOOLEAN NOT NULL DEFAULT 1,
            auto_archive_days INTEGER NOT NULL DEFAULT 90,
            auto_archive_include_cancelled BOOLEAN NOT NULL DEFAULT 0,
            last_auto_archive_at DATETIME,
            last_auto_archive_count INTEGER,
            created_at DATETIME DEFAULT (CURRENT_TIMESTAMP),
            updated_at DATETIME DEFAULT (CURRENT_TIMESTAMP)
        )
        """
    ))


MIGRATION = Migration(
    id="0010_auto_archive_activities",
    description="Add completed_at/archived_by/auto_archive_exempt to action_items (backfilled) and the activity_settings table",
    up=up,
)
