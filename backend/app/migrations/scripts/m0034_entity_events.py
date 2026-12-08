"""
0034 - entity_events table (change history)
===========================================

Adds the append-only ``entity_events`` table behind the History popovers and ``bublex_get_history``: one row per
change of an account, activity, opportunity, person or customer contact, and per create / archive / delete of a note.

Purely additive: no existing table or row is touched. No backfill: the history starts when this migration has run
(there is no true "before" to reconstruct). Idempotent: an existing table is left alone (fresh installs get it from
the model).
"""
from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.entity_event import EntityEvent

    EntityEvent.__table__.create(bind=conn, checkfirst=True)


MIGRATION = Migration(
    id="0034_entity_events",
    description="Add the entity_events table (append-only change history of accounts, activities, opportunities, people, customers and notes)",
    up=up,
)
