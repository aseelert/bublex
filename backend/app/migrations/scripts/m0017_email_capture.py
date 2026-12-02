"""
0017 — email capture tables
===========================

Adds the two tables behind e-mail capture (BL-037):

* ``email_captures``: one row per processed e-mail (normalised Message-ID for duplicate detection,
  the note it created, source and outcome); rows disappear with their note.
* ``email_capture_settings``: singleton row for the optional folder watcher (folder, account,
  summary of the last run).

Purely additive: no existing table or row is touched and nothing needs backfilling. Idempotent:
tables that already exist are left alone (fresh installs get them from the models).
"""
from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.email_capture import EmailCapture, EmailCaptureSettings

    for model in (EmailCapture, EmailCaptureSettings):
        model.__table__.create(bind=conn, checkfirst=True)


MIGRATION = Migration(
    id="0017_email_capture",
    description="Add the email_captures and email_capture_settings tables (e-mail capture, duplicate detection by Message-ID)",
    up=up,
)
