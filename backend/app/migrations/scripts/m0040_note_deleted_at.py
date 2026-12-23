"""
0040 - Recently deleted notes
=============================

Adds a nullable ``deleted_at`` DATETIME to ``notes`` (NULL = a normal note, a timestamp = in Recently deleted).

Why a schema change: a deleted note has to stay complete (text, files, versions, links) and be told apart from an
archived one, and no existing column can say that. Nothing to backfill: notes deleted before this are gone.
Idempotent: an existing column is left alone (fresh installs get it from the model).
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(notes)"))}
    if not existing:  # table missing: it is created from the model with this column
        return
    if "deleted_at" not in existing:
        conn.execute(text("ALTER TABLE notes ADD COLUMN deleted_at DATETIME"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_notes_deleted_at ON notes (deleted_at)"))


MIGRATION = Migration(
    id="0040_note_deleted_at",
    description="Add deleted_at to notes for Recently deleted (nullable; every existing note stays)",
    up=up,
)
