"""
0031 - Attachment storage: database or folder
=============================================

Adds three nullable columns, nothing else:

* ``note_images.storage_path`` TEXT: where the bytes of an attachment live when they are kept in a
  folder instead of the ``data`` BLOB (path relative to the attachment folder). NULL = in the database.
* ``backup_settings.attachment_storage`` TEXT: ``database`` (default, NULL counts as that) or ``folder``,
  where NEW uploads go.
* ``backup_settings.attachment_folder`` TEXT: the folder (NULL = ``<database dir>/files``).

Backfill: none. Every column is NULL, which keeps today's behaviour: all attachments stay in the
database until the user moves them. No data is moved by this migration.
Idempotent: existing columns are left alone (fresh installs get them from the models).
"""
from sqlalchemy import text

from app.migrations.base import Migration

COLUMNS = {
    "note_images": {"storage_path": "TEXT"},
    "backup_settings": {"attachment_storage": "TEXT", "attachment_folder": "TEXT"},
}


def up(conn) -> None:
    for table, columns in COLUMNS.items():
        existing = {row[1] for row in conn.execute(text(f"PRAGMA table_info({table})"))}
        if not existing:  # table missing: created from the model with these columns
            continue
        for name, sql_type in columns.items():
            if name not in existing:
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {sql_type}"))


MIGRATION = Migration(
    id="0031_attachment_storage",
    description="Add note_images.storage_path and backup_settings.attachment_storage / attachment_folder (NULL = keep attachments in the database)",
    up=up,
)
