"""
0038 - year review of the goals
===============================

Adds two tables for the year review on the Goals page (``app/services/goal_review.py``):

* ``goal_review_runs``: one row per analysis run (year, progress, the short Markdown summary and the plan with
  proposals, questions, answers and the suggested status per goal as JSON).
* ``goal_achievement_sources``: the further notes and activities an achievement rests on. When the review merges
  several entries into one, the merged entry keeps every note and activity of its parts.

Why a schema change: a run must outlive a restart (the analysis takes minutes and the questions are answered later),
and one achievement can now have many sources; ``goal_achievements.note_id`` / ``action_item_id`` hold only one.

Purely additive, no backfill. Idempotent: existing tables are left alone (fresh installs get them from the models).
"""
from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.goal import GoalAchievementSource, GoalReviewRun

    GoalReviewRun.__table__.create(bind=conn, checkfirst=True)
    GoalAchievementSource.__table__.create(bind=conn, checkfirst=True)


MIGRATION = Migration(
    id="0038_goal_review",
    description="Add goal_review_runs and goal_achievement_sources (year review of the goals)",
    up=up,
)
