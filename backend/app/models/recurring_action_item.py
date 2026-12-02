"""
Recurring Action Item Models
============================

SQLAlchemy ORM model for recurring action item templates.

Models:
    - RecurringActionItem: Template for creating recurring action items

RecurringActionItem Fields:
    - id: Primary key
    - account_id: Foreign key to accounts (required)
    - title: Template title (required)
    - description: Template description (optional)
    - recurrence_pattern: Enum ('daily', 'weekly', 'biweekly', 'monthly', 'quarterly')
    - recurrence_day: Day of week (0-6) for weekly, day of month (1-31) for monthly
    - is_active: Whether the recurrence is currently active
    - is_archived: Archived templates stop generating (history is kept)
    - last_generated_date: Last date an action item was generated
    - next_generation_date: Next date to generate an action item
    - created_at, updated_at: Timestamps

Relationships:
    - account → Account (many-to-one)
    - generated_items → ActionItem (one-to-many)

Related Files:
    - app/api/recurring_action_items.py: CRUD operations
    - app/services/recurring_action_items_service.py: Background task service
    - frontend/src/components/activities/RecurringActionItemEditor.tsx: UI component
"""
from sqlalchemy import Column, Integer, String, Text, Date, DateTime, Boolean, ForeignKey, Enum as SQLEnum, func
from sqlalchemy.orm import relationship
import enum
from datetime import date, timedelta

from app.database import Base


class RecurrencePattern(str, enum.Enum):
    """Recurrence pattern enum."""
    DAILY = "daily"
    WEEKLY = "weekly"
    BIWEEKLY = "biweekly"
    MONTHLY = "monthly"
    QUARTERLY = "quarterly"


class RecurringActionItem(Base):
    """Recurring action item template model."""

    __tablename__ = "recurring_action_items"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    recurrence_pattern = Column(SQLEnum(RecurrencePattern), nullable=False, index=True)
    recurrence_day = Column(Integer, nullable=True)  # Day of week (0-6) or day of month (1-31)
    is_active = Column(Boolean, default=True, nullable=False, index=True)
    is_archived = Column(Boolean, default=False, nullable=False, index=True)  # Archived templates never generate; generated items stay
    last_generated_date = Column(Date, nullable=True)
    next_generation_date = Column(Date, nullable=False, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # Relationships
    account = relationship("Account", back_populates="recurring_action_items")
    generated_items = relationship("ActionItem", foreign_keys="ActionItem.parent_recurring_id", back_populates="parent_recurring")

    def __repr__(self):
        return f"<RecurringActionItem(id={self.id}, title='{self.title}', pattern='{self.recurrence_pattern}')>"

    def calculate_next_generation_date(self, from_date: date | None = None) -> date:
        """Calculate the next generation date based on recurrence pattern."""
        if from_date is None:
            from_date = self.last_generated_date or date.today()

        if self.recurrence_pattern == RecurrencePattern.DAILY:
            return from_date + timedelta(days=1)
        elif self.recurrence_pattern == RecurrencePattern.WEEKLY:
            return from_date + timedelta(weeks=1)
        elif self.recurrence_pattern == RecurrencePattern.BIWEEKLY:
            return from_date + timedelta(weeks=2)
        elif self.recurrence_pattern == RecurrencePattern.MONTHLY:
            # Add one month
            next_month = from_date.month + 1
            next_year = from_date.year
            if next_month > 12:
                next_month = 1
                next_year += 1
            # Use recurrence_day if set, otherwise use same day
            day = self.recurrence_day if self.recurrence_day else from_date.day
            # Handle month-end edge cases
            try:
                return date(next_year, next_month, min(day, 28))
            except ValueError:
                # If day is invalid for month, use last day of month
                if next_month == 2:
                    return date(next_year, next_month, 28)
                elif next_month in [4, 6, 9, 11]:
                    return date(next_year, next_month, 30)
                else:
                    return date(next_year, next_month, 31)
        elif self.recurrence_pattern == RecurrencePattern.QUARTERLY:
            # Add three months
            next_month = from_date.month + 3
            next_year = from_date.year
            while next_month > 12:
                next_month -= 12
                next_year += 1
            day = self.recurrence_day if self.recurrence_day else from_date.day
            try:
                return date(next_year, next_month, min(day, 28))
            except ValueError:
                if next_month == 2:
                    return date(next_year, next_month, 28)
                elif next_month in [4, 6, 9, 11]:
                    return date(next_year, next_month, 30)
                else:
                    return date(next_year, next_month, 31)
        
        return from_date + timedelta(days=1)  # Fallback