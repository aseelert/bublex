"""
0008 — system note templates
============================

The built-in note templates used to be created only when the UI called
``POST /api/note-templates/initialize``. Seeding them here means every install, new or
upgraded, has them without a UI round trip (and a scripted ``init_db`` produces a
usable database).

Inserts only templates that are missing (matched by name among system templates);
existing and custom templates are never modified. Idempotent.
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    import json

    from app.models.note_template import SYSTEM_TEMPLATES, NoteTemplate

    NoteTemplate.__table__.create(bind=conn, checkfirst=True)
    existing = {row[0] for row in conn.execute(text("SELECT name FROM note_templates WHERE is_system = 1"))}
    for template in SYSTEM_TEMPLATES:
        if template["name"] in existing:
            continue
        conn.execute(
            text(
                "INSERT INTO note_templates (name, description, content_template, meeting_type, default_tags, is_system)"
                " VALUES (:name, :description, :content_template, :meeting_type, :default_tags, 1)"
            ),
            {
                "name": template["name"],
                "description": template["description"],
                "content_template": template["content_template"],
                "meeting_type": template["meeting_type"],
                "default_tags": json.dumps(template["default_tags"]),
            },
        )


MIGRATION = Migration(
    id="0008_seed_system_templates",
    description="Seed the built-in note templates if missing (custom templates untouched)",
    up=up,
)
