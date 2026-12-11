"""
0037 - goal achievements from activities
========================================

Adds ``goal_achievements.action_item_id`` (the completed activity an achievement was found in) and a unique index on
(goal_id, action_item_id), so completed activities count for goals the same way saved notes do, and a re-check never
adds the same activity twice. Why a schema change: the link from an achievement to its activity must be stored (to
open it, and to know it was checked); no existing column can hold it.

Additive, no backfill (the year check on the Goals page finds past activities when the user starts it). Idempotent.
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(goal_achievements)"))}
    if not existing:  # table missing: created from the model with the column and index
        return
    if "action_item_id" not in existing:
        conn.execute(text("ALTER TABLE goal_achievements ADD COLUMN action_item_id INTEGER REFERENCES action_items(id) ON DELETE SET NULL"))
    conn.execute(text("CREATE INDEX IF NOT EXISTS ix_goal_achievements_action_item_id ON goal_achievements (action_item_id)"))
    conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_goal_achievement_activity ON goal_achievements (goal_id, action_item_id)"))


MIGRATION = Migration(
    id="0037_goal_activities",
    description="Add goal_achievements.action_item_id (achievements found in completed activities)",
    up=up,
)
