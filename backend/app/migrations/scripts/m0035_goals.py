"""
0035 - goals and goal_achievements tables (yearly goals)
========================================================

Adds the tables behind the Goals page and ``bublex_*_goal*`` tools: yearly goals and the achievements that count for
them (added by hand, or found when a note is saved; see app/services/goal_matching.py), and two optional columns
``user_preferences.goal_tool_url`` / ``goal_tool_label`` (a link to the company's own goal tool, shown on the page).

Why a schema change: goals and their achievements are new records with their own lifecycle (create, edit, archive,
restore, delete) and a link to the note they came from; no existing table can hold them.

Purely additive: no existing row is touched, no backfill (there are no goals before this feature; the link is empty).
Idempotent: existing tables are left alone (fresh installs get them from the models).
"""
from sqlalchemy import text

from app.migrations.base import Migration

PREF_COLUMNS = (("goal_tool_url", "VARCHAR(2000)"), ("goal_tool_label", "VARCHAR(100)"))


def up(conn) -> None:
    from app.models.goal import Goal, GoalAchievement

    Goal.__table__.create(bind=conn, checkfirst=True)
    GoalAchievement.__table__.create(bind=conn, checkfirst=True)
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(user_preferences)"))}
    if existing:  # table missing: it is created from the model with the columns
        for name, kind in PREF_COLUMNS:
            if name not in existing:
                conn.execute(text(f"ALTER TABLE user_preferences ADD COLUMN {name} {kind}"))


MIGRATION = Migration(
    id="0035_goals",
    description="Add the goals and goal_achievements tables and user_preferences.goal_tool_url / goal_tool_label (yearly goals)",
    up=up,
)
