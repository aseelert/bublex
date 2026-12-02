"""
0004 — prompt assignments
=========================

New table ``prompt_assignments``: which custom prompt an application area uses.
No row = the built-in default. ``prompt_id`` points at any variant of the chosen
logical prompt; the language variant is picked at run time. Purely additive.
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    conn.execute(text(
        """
        CREATE TABLE IF NOT EXISTS prompt_assignments (
            application VARCHAR(50) PRIMARY KEY,
            prompt_id INTEGER,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
        """
    ))


MIGRATION = Migration(
    id="0004_prompt_assignments",
    description="Add prompt_assignments table: which custom prompt each AI application uses (new table)",
    up=up,
)
