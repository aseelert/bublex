"""
0026 - People: contact details (title, email, phone, address)
==============================================================

Adds nullable ``persons.title``, ``persons.email``, ``persons.phone`` and ``persons.address`` so a team member can
carry the same contact details as a customer contact. Nothing to backfill: existing people keep empty (NULL) values.
Idempotent: existing columns are left alone (fresh installs get them from the model).
"""
from sqlalchemy import text

from app.migrations.base import Migration

_COLUMNS = ("title", "email", "phone", "address")


def up(conn) -> None:
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(persons)"))}
    if not existing:  # table missing: it is created from the model with these columns
        return
    for column in _COLUMNS:
        if column not in existing:
            conn.execute(text(f"ALTER TABLE persons ADD COLUMN {column} VARCHAR"))


MIGRATION = Migration(
    id="0026_person_contact_fields",
    description="Add persons.title/email/phone/address (nullable; existing people stay empty)",
    up=up,
)
