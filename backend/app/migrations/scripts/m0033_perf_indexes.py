"""
0033 - Performance indexes
==========================

Adds indexes for the filters the lists, statistics and the Today digest use (additive, no data change):

* ``opportunities``: ``stage``, (``archived``, ``stage``), ``last_checked``
* ``customers``: ``email`` (duplicate checks, e-mail import matching)
* ``action_items``: (``status``, ``is_archived``, ``due_date``)

Backfill: none. Idempotent: ``CREATE INDEX IF NOT EXISTS``; a missing table is skipped (a fresh install
creates the indexes from the models).
"""
from sqlalchemy import text

from app.migrations.base import Migration

INDEXES = (
    ("ix_opportunities_stage", "opportunities", "stage"),
    ("ix_opportunities_archived_stage", "opportunities", "archived, stage"),
    ("ix_opportunities_last_checked", "opportunities", "last_checked"),
    ("ix_customers_email", "customers", "email"),
    ("ix_action_items_status_archived_due", "action_items", "status, is_archived, due_date"),
)


def up(conn) -> None:
    for name, table, columns in INDEXES:
        exists = conn.execute(text("SELECT 1 FROM sqlite_master WHERE type='table' AND name=:t"), {"t": table}).first()
        if not exists:
            continue
        conn.execute(text(f"CREATE INDEX IF NOT EXISTS {name} ON {table} ({columns})"))


MIGRATION = Migration(
    id="0033_perf_indexes",
    description="Indexes: opportunities(stage, archived+stage, last_checked), customers(email), action_items(status, is_archived, due_date)",
    up=up,
)
