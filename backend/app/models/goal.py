"""
Goal and GoalAchievement Models
===============================

Yearly goals ("Ship two reference customers in 2026") and the achievements that count for them. An achievement is
added by hand, or found automatically when a note is saved (``app/services/goal_matching.py``): a clear match is
added at once (``state = confirmed``), an unclear one waits as a suggestion (``state = suggested``) until it is
added or dismissed. A dismissed match is kept (``state = dismissed``) so editing the note never brings it back.

Goal fields:
    - title, goal_text (what "done" means), year
    - status: ``active`` (in progress) | ``overachieved`` | ``achieved`` | ``not_achieved`` | ``dropped``; only active
      goals are matched against notes
    - group_id: optional group of the same year (``GoalGroup``, e.g. "Skills"), migration 0036
    - position: order within a year
    - is_archived / archived_at: archive and restore (archived goals are never matched)

GoalAchievement fields:
    - goal_id: the goal (deleting a goal deletes its achievements)
    - title, description, achieved_on (date)
    - note_id: the note it came from (NULL when added by hand or when the note was deleted); one row per goal and note
    - action_item_id: the completed activity it came from (migration 0037); one row per goal and activity
    - state: ``confirmed`` | ``suggested`` | ``dismissed``
    - source: ``manual`` | ``auto`` (found when a note was saved) | ``mcp``
    - score: similarity of the note to the goal when it was found (0..1), NULL for manual rows
    - is_archived / archived_at: archive and restore

GoalAchievementSource (migration 0038): the further notes and activities one achievement rests on, once several
entries were merged into one in the year review. ``note_id`` / ``action_item_id`` on the achievement stay its first source.

GoalReviewRun (migration 0038): one run of the year review (``app/services/goal_review.py``): its progress, the short
Markdown summary and the plan (proposals, questions with their answers, suggested status per goal) as JSON.

Related Files:
    - app/api/goals.py: REST API
    - app/api/mcp_goals.py: MCP tools
    - app/services/goals.py, app/services/goal_matching.py
    - app/migrations/scripts/m0035_goals.py: creates both tables on upgraded databases
"""
from sqlalchemy import Boolean, Column, Date, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint, func
from sqlalchemy.orm import relationship

from app.database import Base


class GoalGroup(Base):
    """A group of goals for one year ("Business Outcomes", "Skills", "Behaviors", ...), like a company goal plan."""

    __tablename__ = "goal_groups"
    __table_args__ = (UniqueConstraint("year", "name", name="uq_goal_group_year_name"),)

    id = Column(Integer, primary_key=True, index=True)
    year = Column(Integer, nullable=False, index=True)
    name = Column(String(60), nullable=False)
    position = Column(Integer, nullable=False, default=0, server_default="0")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    goals = relationship("Goal", back_populates="group")

    def __repr__(self):
        return f"<GoalGroup(id={self.id}, {self.year} {self.name!r})>"


class Goal(Base):
    """A goal for one year."""

    __tablename__ = "goals"
    __table_args__ = (Index("ix_goals_year_archived", "year", "is_archived"),)

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(200), nullable=False)
    goal_text = Column(Text, nullable=True)
    year = Column(Integer, nullable=False)
    status = Column(String(12), nullable=False, default="active", server_default="active")
    group_id = Column(Integer, ForeignKey("goal_groups.id", ondelete="SET NULL"), nullable=True, index=True)  # migration 0036
    position = Column(Integer, nullable=False, default=0, server_default="0")
    is_archived = Column(Boolean, nullable=False, default=False, server_default="0")
    archived_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    achievements = relationship("GoalAchievement", back_populates="goal", cascade="all, delete-orphan", passive_deletes=True)
    group = relationship("GoalGroup", back_populates="goals")

    def __repr__(self):
        return f"<Goal(id={self.id}, {self.year} {self.title!r})>"


class GoalAchievement(Base):
    """Something that counts for a goal; from a note or added by hand."""

    __tablename__ = "goal_achievements"
    __table_args__ = (
        UniqueConstraint("goal_id", "note_id", name="uq_goal_achievement_note"),
        Index("uq_goal_achievement_activity", "goal_id", "action_item_id", unique=True),
    )

    id = Column(Integer, primary_key=True, index=True)
    goal_id = Column(Integer, ForeignKey("goals.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(500), nullable=False)
    description = Column(Text, nullable=True)
    achieved_on = Column(Date, nullable=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True, index=True)
    # the completed activity it came from (migration 0037); one row per goal and activity
    action_item_id = Column(Integer, ForeignKey("action_items.id", ondelete="SET NULL"), nullable=True, index=True)
    state = Column(String(10), nullable=False, default="confirmed", server_default="confirmed")
    source = Column(String(10), nullable=False, default="manual", server_default="manual")
    score = Column(Float, nullable=True)
    is_archived = Column(Boolean, nullable=False, default=False, server_default="0")
    archived_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    goal = relationship("Goal", back_populates="achievements")

    def __repr__(self):
        return f"<GoalAchievement(id={self.id}, goal={self.goal_id}, {self.state})>"


class GoalAchievementSource(Base):
    """One more note or activity an achievement rests on (entries merged in the year review keep all their sources)."""

    __tablename__ = "goal_achievement_sources"
    __table_args__ = (
        Index("uq_goal_achievement_source_note", "achievement_id", "note_id", unique=True),
        Index("uq_goal_achievement_source_activity", "achievement_id", "action_item_id", unique=True),
    )

    id = Column(Integer, primary_key=True, index=True)
    achievement_id = Column(Integer, ForeignKey("goal_achievements.id", ondelete="CASCADE"), nullable=False, index=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True, index=True)
    action_item_id = Column(Integer, ForeignKey("action_items.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())


class GoalReviewRun(Base):
    """One run of the year review: analysis in the background, then proposals and questions the user works through."""

    __tablename__ = "goal_review_runs"

    id = Column(Integer, primary_key=True, index=True)
    year = Column(Integer, nullable=False, index=True)
    status = Column(String(10), nullable=False, default="running", server_default="running")  # running | ready | failed | stopped
    stage = Column(String(12), nullable=False, default="evidence", server_default="evidence")  # evidence | merge | questions | done
    progress_done = Column(Integer, nullable=False, default=0, server_default="0")
    progress_total = Column(Integer, nullable=False, default=0, server_default="0")
    scan = Column(Boolean, nullable=False, default=False, server_default="0")  # notes and activities were looked through again
    model = Column(String(120), nullable=True)  # provider and model that wrote it, e.g. "Ollama · gemma3"
    summary_md = Column(Text, nullable=True)
    plan_json = Column(Text, nullable=True)
    error = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    finished_at = Column(DateTime, nullable=True)

    def __repr__(self):
        return f"<GoalReviewRun(id={self.id}, {self.year}, {self.status})>"
