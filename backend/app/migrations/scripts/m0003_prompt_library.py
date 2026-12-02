"""
0003 — prompt library
=====================

New table ``prompts`` for user-created prompts (variants per language, model
hints, one application area each). The built-in prompts stay in ``ai_settings``
untouched, so defaults can never be lost. Purely additive.
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    conn.execute(text(
        """
        CREATE TABLE IF NOT EXISTS prompts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name VARCHAR(200) NOT NULL,
            application VARCHAR(50) NOT NULL,
            language VARCHAR(10),
            model_hint VARCHAR(100),
            description VARCHAR(500),
            body TEXT NOT NULL,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """
    ))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_prompts_application ON prompts (application)"))


MIGRATION = Migration(
    id="0003_prompt_library",
    description="Add prompts table for custom prompts and language variants (new table, built-in prompts untouched)",
    up=up,
)
