"""
0018 — saved views table
========================

Adds ``saved_views`` (BL-032): named filter presets stored on the server, one row per view
(scope, name, JSON filters, position).

Purely additive: no existing table or row is touched and nothing needs backfilling. The old
browser-only presets (localStorage) are imported by the frontend once, through
``POST /api/saved-views/import``. Idempotent: an existing table is left alone (fresh installs
get it from the model).
"""
from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.saved_view import SavedView

    SavedView.__table__.create(bind=conn, checkfirst=True)


MIGRATION = Migration(
    id="0018_saved_views",
    description="Add the saved_views table (filter presets / smart lists stored on the server)",
    up=up,
)
