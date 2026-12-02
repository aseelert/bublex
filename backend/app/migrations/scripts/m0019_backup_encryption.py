"""
0019 — encrypted backups
========================

Adds ``backup_settings.encrypt_backups`` (BOOLEAN NOT NULL DEFAULT 0): whether new backup files
are encrypted with the stored passphrase. Existing installs keep writing plain backups until the
user switches encryption on (no behaviour change). The passphrase itself is never stored in the
database (key file or environment, see ``app/services/backup_service.py``).

Purely additive and idempotent; skipped when the table does not exist yet (it is then created
with the column by the ORM model).
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    tables = {row[0] for row in conn.execute(text("SELECT name FROM sqlite_master WHERE type = 'table'"))}
    if "backup_settings" not in tables:
        return
    columns = {row[1] for row in conn.execute(text("PRAGMA table_info(backup_settings)"))}
    if "encrypt_backups" not in columns:
        conn.execute(text("ALTER TABLE backup_settings ADD COLUMN encrypt_backups BOOLEAN NOT NULL DEFAULT 0"))


MIGRATION = Migration(
    id="0019_backup_encryption",
    description="Add backup_settings.encrypt_backups (default off): optional encryption of new backup files (additive)",
    up=up,
)
