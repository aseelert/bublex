"""
0029 - Accounts: manual health settings
=======================================

Adds five nullable columns to ``accounts`` so the owner can tune the account health score by hand:

* ``health_cadence_days`` INTEGER: expected contact rhythm (replaces ``stale_account_days`` for this account).
* ``health_snooze_until`` DATE: until then the account is shown as "snoozed" (neutral, no risk colour).
* ``health_override_level`` TEXT (good | watch | risk) with ``health_override_until`` DATE (NULL = until removed):
  a manual level.
* ``health_note`` TEXT: why.

Backfill: none. Every column is NULL, which means "automatic", so no existing account changes colour.
Idempotent: existing columns are left alone (fresh installs get them from the model).
"""
from sqlalchemy import text

from app.migrations.base import Migration

COLUMNS = {
    "health_cadence_days": "INTEGER",
    "health_snooze_until": "DATE",
    "health_override_level": "TEXT",
    "health_override_until": "DATE",
    "health_note": "TEXT",
}


def up(conn) -> None:
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(accounts)"))}
    if not existing:  # table missing: it is created from the model with these columns
        return
    for name, sql_type in COLUMNS.items():
        if name not in existing:
            conn.execute(text(f"ALTER TABLE accounts ADD COLUMN {name} {sql_type}"))


MIGRATION = Migration(
    id="0029_account_health_settings",
    description="Add accounts.health_cadence_days / health_snooze_until / health_override_level / health_override_until / health_note (all NULL = automatic)",
    up=up,
)
