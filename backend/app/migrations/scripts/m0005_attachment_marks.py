"""
0005 — attachment marks
=======================

New table ``attachment_marks`` recording whether an attachment is a *transcript*
(``source`` = ``user`` when set by hand, ``auto`` when detected). Kept separate so
the existing ``note_images`` table is not altered. Purely additive.
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    conn.execute(text(
        """
        CREATE TABLE IF NOT EXISTS attachment_marks (
            attachment_id VARCHAR(64) PRIMARY KEY,
            transcript BOOLEAN NOT NULL,
            source VARCHAR(10) NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """
    ))


MIGRATION = Migration(
    id="0005_attachment_marks",
    description="Add attachment_marks table: transcript marks/auto-detection per attachment (new table, note_images untouched)",
    up=up,
)
