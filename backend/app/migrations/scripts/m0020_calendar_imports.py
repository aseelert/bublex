"""
0020 — calendar imports table
=============================

Adds ``calendar_imports`` (BL-036): the UID of every calendar event that was turned into a meeting
note, so importing the same ``.ics`` event twice is detected. Rows disappear with their note.

Purely additive: no existing table or row is touched and nothing needs backfilling. Idempotent: a
table that already exists is left alone (fresh installs get it from the model).
"""
from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.calendar_import import CalendarImport

    CalendarImport.__table__.create(bind=conn, checkfirst=True)


MIGRATION = Migration(
    id="0020_calendar_imports",
    description="Add the calendar_imports table (duplicate detection by UID when importing .ics events)",
    up=up,
)
