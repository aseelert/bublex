"""
0013 — notes full-text index
============================

Adds the SQLite FTS5 table ``notes_fts`` (title, content, tags), the triggers that keep it in
sync with ``notes`` and ``note_tags``, and backfills it from the existing notes. Used by the
hybrid search mode (see ``app/services/fts_service.py`` for the tokenizer choice).

Purely additive and idempotent: an existing table is kept, missing triggers are re-created,
and the backfill only runs when the table is created. When the SQLite build has no FTS5 /
trigram support nothing is created and search falls back to LIKE matching.
"""
from app.migrations.base import Migration
from app.services.fts_service import ensure_fts


def up(conn) -> None:
    ensure_fts(conn)


MIGRATION = Migration(
    id="0013_notes_fts",
    description="Add FTS5 index over note title/content/tags with sync triggers and backfill (additive)",
    up=up,
)
