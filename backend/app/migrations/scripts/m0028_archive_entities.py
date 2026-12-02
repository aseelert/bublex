"""
0028 - Archive and restore for accounts, people, customers and clusters
=======================================================================

Adds a nullable ``archived_at`` DATETIME to ``accounts``, ``persons``, ``customers`` and ``clusters``
(NULL = active, a timestamp = archived and hidden from the default views, restorable). Nothing to backfill:
every existing row stays active. Idempotent: existing columns are left alone (fresh installs get them from the model).
"""
from sqlalchemy import text

from app.migrations.base import Migration

_TABLES = ("accounts", "persons", "customers", "clusters")


def up(conn) -> None:
    for table in _TABLES:
        existing = {row[1] for row in conn.execute(text(f"PRAGMA table_info({table})"))}
        if not existing:  # table missing: it is created from the model with this column
            continue
        if "archived_at" not in existing:
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN archived_at DATETIME"))
        conn.execute(text(f"CREATE INDEX IF NOT EXISTS ix_{table}_archived_at ON {table} (archived_at)"))


MIGRATION = Migration(
    id="0028_archive_entities",
    description="Add archived_at to accounts/persons/customers/clusters (nullable; everything stays active)",
    up=up,
)
