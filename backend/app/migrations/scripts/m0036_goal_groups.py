"""
0036 - goal groups per year (like the groups of a company goal plan)
====================================================================

Adds the table ``goal_groups`` (year, name, position) and ``goals.group_id`` (NULL = no group), so the Goals page can
group goals the way a company goal plan does (SAP SuccessFactors: Business Outcomes, Skills, Behaviors). Groups are
records of their own per year: created, renamed, reordered and deleted on the page. Why a schema change: a group has
its own name and order per year and is shared by several goals; no existing table can hold it.

Additive, no backfill (existing goals have no group until the user sets one). Deleting a group keeps its goals
(``group_id`` becomes NULL). Idempotent: an existing table or column is kept. The new goal statuses (overachieved,
not_achieved) need no change: ``goals.status`` is a text column.
"""
from sqlalchemy import text

from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.goal import GoalGroup

    GoalGroup.__table__.create(bind=conn, checkfirst=True)
    existing = {row[1] for row in conn.execute(text("PRAGMA table_info(goals)"))}
    if existing and "group_id" not in existing:  # table missing: created from the model with the column
        conn.execute(text("ALTER TABLE goals ADD COLUMN group_id INTEGER REFERENCES goal_groups(id) ON DELETE SET NULL"))


MIGRATION = Migration(
    id="0036_goal_groups",
    description="Add goal_groups (per year) and goals.group_id (group goals: Business Outcomes, Skills, Behaviors, ...)",
    up=up,
)
