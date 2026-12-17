"""
0039 - sponsor state (free note limit)
======================================

Adds ``sponsor_state`` (key/value) and records ``grandfathered_notes``: the number of notes this database holds
at the moment the free note limit arrives. A database that already has more notes than the free limit keeps that
count as its limit, so no existing user is blocked by the upgrade (``app/sponsor.py``).

Why a schema change: the number belongs to the database (each database has its own count, and it must travel
with a backup), and no existing table holds free key/value data.

Backfill: the true value is known, it is ``COUNT(*)`` of ``notes`` (archived notes included) at upgrade time.
A fresh install has no notes, so it records 0. Idempotent: an existing row is never overwritten.
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.sponsor_state import SponsorState

    SponsorState.__table__.create(bind=conn, checkfirst=True)
    if conn.execute(text("SELECT 1 FROM sponsor_state WHERE key = 'grandfathered_notes'")).first():
        return
    has_notes = conn.execute(text("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notes'")).first()
    count = int(conn.execute(text("SELECT COUNT(*) FROM notes")).scalar() or 0) if has_notes else 0
    conn.execute(text("INSERT INTO sponsor_state (key, value) VALUES ('grandfathered_notes', :value)"), {"value": str(count)})


MIGRATION = Migration(
    id="0039_sponsor_state",
    description="Add sponsor_state and record how many notes exist now (free note limit: existing databases keep their count)",
    up=up,
)
