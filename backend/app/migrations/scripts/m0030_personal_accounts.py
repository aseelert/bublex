"""
0030 - Personal accounts
========================

Adds two boolean columns (additive, no data change):

* ``accounts.is_personal`` BOOLEAN NOT NULL DEFAULT 0: a personal account is a private space. It works like any
  account, but cross-account views leave it out unless "include private" is switched on
  (see ``app/services/archive_filter.py``).
* ``user_preferences.hide_personal_accounts`` BOOLEAN NOT NULL DEFAULT 0: the "Hide personal accounts" switch
  next to "Mask account names".

Backfill: none. Every existing row gets 0 (not personal / not hidden), so nothing changes for existing data.
Idempotent: existing columns are left alone (fresh installs get them from the models).
"""
from sqlalchemy import text

from app.migrations.base import Migration

COLUMNS = (
    ("accounts", "is_personal"),
    ("user_preferences", "hide_personal_accounts"),
)


def up(conn) -> None:
    for table, name in COLUMNS:
        existing = {row[1] for row in conn.execute(text(f"PRAGMA table_info({table})"))}
        if not existing:  # table missing: it is created from the model with the column
            continue
        if name not in existing:
            conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} BOOLEAN NOT NULL DEFAULT 0"))


MIGRATION = Migration(
    id="0030_personal_accounts",
    description="Add accounts.is_personal and user_preferences.hide_personal_accounts (both default 0)",
    up=up,
)
