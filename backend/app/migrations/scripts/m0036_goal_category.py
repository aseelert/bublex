"""
0036 - goals.category (group goals like the company goal plan)
==============================================================

Adds ``goals.category`` (text, NULL = no group), for example "Business Outcomes", "Skills" or "Behaviors", so the Goals
page groups goals the way a company goal plan (SAP SuccessFactors) does. Why a schema change: the group belongs to
each goal and is edited with it; no existing column can hold it.

Additive, no backfill (existing goals have no group until the user sets one). Idempotent: an existing column is kept.
The new goal statuses (overachieved, not_achieved) need no change: ``goals.status`` is a text column.
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(goals)"))}
    if existing and "category" not in existing:  # table missing: created from the model with the column
        conn.execute(text("ALTER TABLE goals ADD COLUMN category VARCHAR(60)"))


MIGRATION = Migration(
    id="0036_goal_category",
    description="Add goals.category (group goals: Business Outcomes, Skills, Behaviors, ...)",
    up=up,
)
