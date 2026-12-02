"""
0016 — performance indexes
==========================

Adds indexes for the lookups the app does all the time and that scanned whole tables:

* ``notes (account_id, is_archived, position)``  the account page ("this account's active notes in custom order")
* ``note_assignments (person_id)``               notes of a person (the primary key starts with ``note_id``)
* ``note_tags (tag_name)``                       tag filters and the tag list (the primary key starts with ``note_id``)
* ``note_customers (customer_id)``               notes of a customer contact
* ``action_item_persons (person_id)``            activities of a person
* ``action_item_notes (note_id)``                activities of a note
* ``action_item_customers (customer_id)``        activities of a customer contact

Indexes only: no table is rebuilt and no row changes. ``CREATE INDEX IF NOT EXISTS`` makes it idempotent,
and a table that does not exist on a very old database is skipped (it gets the index from the ORM model
when it is created). The ORM models declare the same indexes under the same names, so a fresh install and
an upgraded database end up identical.
"""
from sqlalchemy import text

from app.migrations.base import Migration

_INDEXES = [
    ("ix_notes_account_archived_position", "notes", "account_id, is_archived, position"),
    ("ix_note_assignments_person_id", "note_assignments", "person_id"),
    ("ix_note_tags_tag_name", "note_tags", "tag_name"),
    ("ix_note_customers_customer_id", "note_customers", "customer_id"),
    ("ix_action_item_persons_person_id", "action_item_persons", "person_id"),
    ("ix_action_item_notes_note_id", "action_item_notes", "note_id"),
    ("ix_action_item_customers_customer_id", "action_item_customers", "customer_id"),
]


def up(conn) -> None:
    existing = {row[0] for row in conn.execute(text("SELECT name FROM sqlite_master WHERE type = 'table'"))}
    for name, table, columns in _INDEXES:
        if table in existing:
            conn.execute(text(f"CREATE INDEX IF NOT EXISTS {name} ON {table} ({columns})"))


MIGRATION = Migration(
    id="0016_performance_indexes",
    description="Add indexes on join tables and notes (account, archived, position) so lookups stop scanning whole tables (indexes only)",
    up=up,
)
