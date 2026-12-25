"""
Action Item Models
==================

SQLAlchemy ORM models for action items (tasks) and junction tables.

Models:
    - ActionItem: Main task/action item model
    - ActionItemNote: Many-to-many relationship between action items and notes
    - ActionItemPerson: Many-to-many relationship between action items and persons

ActionItem Fields:
    - id: Primary key
    - account_id: Foreign key to accounts (required)
    - title: Action item title (required)
    - description: Detailed description (optional)
    - status: Enum ('open', 'in_progress', 'completed', 'cancelled')
    - due_date: Target completion date
    - due_time / due_end_time: optional start / end time on due_date (calendar export; null = whole day)
    - include_in_calendar: False keeps the activity out of the calendar feed and its .ics (default True)
    - position: Integer for drag-and-drop ordering
    - is_archived, archived_at: Archive flag (hidden from lists and counts by default,
      independent of status) and when it was archived
    - archived_by: 'user' (archived by hand) or 'auto' (archived by the auto-archive job)
    - completed_at: When the status last became 'completed' (set/cleared by
      app/services/action_item_status.py; the clock for auto-archiving)
    - auto_archive_exempt: Set when an auto-archived item is restored, so the job never
      archives it again
    - created_at, updated_at: Timestamps

Relationships:
    - account → Account (many-to-one)
    - note_assignments → ActionItemNote → Note (many-to-many)
    - person_assignments → ActionItemPerson → Person (many-to-many)

Related Files:
    - app/api/action_items.py: CRUD operations for action items
    - app/schemas/action_item.py: Pydantic schemas for API
    - frontend/src/components/ActionItemCard.tsx: UI component
    - frontend/src/components/ActionItemEditor.tsx: Create/edit modal

Status Enum:
    - 'open': Not started
    - 'in_progress': Currently being worked on
    - 'completed': Finished
    - 'cancelled': No longer needed

Migration Note:
    Originally had single note_id and assigned_person_id columns.
    Migrated to many-to-many via action_item_notes and action_item_persons.
    See app/database.py for migration functions.
"""
from sqlalchemy import Column, Integer, String, Text, Date, DateTime, Time, Boolean, ForeignKey, Index, Enum as SQLEnum, func, text
from sqlalchemy.orm import relationship
import enum

from app.database import Base
from app.models.user_activity import ItemType, drop_with


class ActionItemStatus(str, enum.Enum):
    """Action item status enum."""
    OPEN = "open"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class ActionItemNote(Base):
    """Many-to-many relationship between action items and notes."""

    __tablename__ = "action_item_notes"
    __table_args__ = (Index("ix_action_item_notes_note_id", "note_id"),)  # "activities of note X"

    action_item_id = Column(Integer, ForeignKey("action_items.id", ondelete="CASCADE"), primary_key=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), primary_key=True)

    # Relationships
    action_item = relationship("ActionItem", back_populates="note_assignments")
    note = relationship("Note", back_populates="action_item_assignments")

    def __repr__(self):
        return f"<ActionItemNote(action_item_id={self.action_item_id}, note_id={self.note_id})>"


class ActionItemPerson(Base):
    """Many-to-many relationship between action items and persons."""

    __tablename__ = "action_item_persons"
    __table_args__ = (Index("ix_action_item_persons_person_id", "person_id"),)  # "activities of person X"

    action_item_id = Column(Integer, ForeignKey("action_items.id", ondelete="CASCADE"), primary_key=True)
    person_id = Column(Integer, ForeignKey("persons.id", ondelete="CASCADE"), primary_key=True)

    # Relationships
    action_item = relationship("ActionItem", back_populates="person_assignments")
    person = relationship("Person", back_populates="action_item_assignments")

    def __repr__(self):
        return f"<ActionItemPerson(action_item_id={self.action_item_id}, person_id={self.person_id})>"


class ActionItem(Base):
    """Action item model representing tasks and action items."""

    __tablename__ = "action_items"
    __table_args__ = (Index("ix_action_items_status_archived_due", "status", "is_archived", "due_date"),)

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    status = Column(SQLEnum(ActionItemStatus), default=ActionItemStatus.OPEN, nullable=False, index=True)
    due_date = Column(Date, nullable=True, index=True)
    due_time = Column(Time, nullable=True)  # Optional start time on due_date (local time); null = whole-day entry
    due_end_time = Column(Time, nullable=True)  # Optional end time (needs due_time, after it)
    include_in_calendar = Column(Boolean, default=True, server_default=text("1"), nullable=False)  # False: not in the calendar feed / .ics
    position = Column(Integer, default=0, index=True)  # For drag-and-drop ordering
    parent_recurring_id = Column(Integer, ForeignKey("recurring_action_items.id", ondelete="SET NULL"), nullable=True, index=True)  # Link to recurring template
    is_archived = Column(Boolean, default=False, nullable=False, index=True)  # Archive status (independent of status)
    archived_at = Column(DateTime(timezone=True), nullable=True)  # When it was archived; cleared on unarchive
    archived_by = Column(String(10), nullable=True)  # 'user' | 'auto'; cleared on unarchive
    completed_at = Column(DateTime(timezone=True), nullable=True)  # UTC; set when status becomes completed, cleared when it leaves
    auto_archive_exempt = Column(Boolean, default=False, nullable=False)  # True after an auto-archived item was restored
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    account = relationship("Account", back_populates="action_items")
    note_assignments = relationship("ActionItemNote", back_populates="action_item", cascade="all, delete-orphan")
    person_assignments = relationship("ActionItemPerson", back_populates="action_item", cascade="all, delete-orphan")
    # Many-to-many relationship with external customer contacts via
    # action_item_customers (mirrors person_assignments -> ActionItemPerson).
    assigned_customers = relationship(
        "Customer",
        secondary="action_item_customers",
        back_populates="action_items",
        lazy='select',
    )
    parent_recurring = relationship("RecurringActionItem", foreign_keys=[parent_recurring_id])

    def __repr__(self):
        return f"<ActionItem(id={self.id}, title='{self.title}', status='{self.status}')>"


drop_with(ActionItem, ItemType.ACTION_ITEM)
