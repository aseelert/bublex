"""
0035 - goals and goal_achievements tables (yearly goals)
========================================================

Adds the tables behind the Goals page and ``bublex_*_goal*`` tools: yearly goals and the achievements that count for
them (added by hand, or found when a note is saved; see app/services/goal_matching.py).

Why a schema change: goals and their achievements are new records with their own lifecycle (create, edit, archive,
restore, delete) and a link to the note they came from; no existing table can hold them.

Purely additive: no existing table or row is touched, no backfill (there are no goals before this feature).
Idempotent: existing tables are left alone (fresh installs get them from the models).
"""
from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.goal import Goal, GoalAchievement

    Goal.__table__.create(bind=conn, checkfirst=True)
    GoalAchievement.__table__.create(bind=conn, checkfirst=True)


MIGRATION = Migration(
    id="0035_goals",
    description="Add the goals and goal_achievements tables (yearly goals and the achievements that count for them)",
    up=up,
)
