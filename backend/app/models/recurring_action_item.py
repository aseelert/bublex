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
    - recurrence_day: Day of month (1-31) for monthly and quarterly. For weekly and biweekly the weekday of
      next_generation_date counts and this value is only kept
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
    - frontend/src/components/activities/RecurringActivities.tsx: UI component
"""
from sqlalchemy import event, Column, Integer, String, Text, Date, DateTime, Boolean, ForeignKey, Enum as SQLEnum, func
from sqlalchemy.orm import relationship
import enum
from calendar import monthrange
from datetime import date, timedelta

from app.database import Base


class RecurrencePattern(str, enum.Enum):
    """Recurrence pattern enum."""
    DAILY = "daily"
    WEEKLY = "weekly"
    BIWEEKLY = "biweekly"
    MONTHLY = "monthly"
    QUARTERLY = "quarterly"


DAYS = {RecurrencePattern.DAILY: 1, RecurrencePattern.WEEKLY: 7, RecurrencePattern.BIWEEKLY: 14}
MONTHS = {RecurrencePattern.MONTHLY: 1, RecurrencePattern.QUARTERLY: 3}


class RecurringActionItem(Base):
    """Recurring action item template model."""

    __tablename__ = "recurring_action_items"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String, nullable=False)
    description = Column(Text, nullable=True)
    recurrence_pattern = Column(SQLEnum(RecurrencePattern), nullable=False, index=True)
    recurrence_day = Column(Integer, nullable=True)  # Day of month (1-31), see above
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
        """The date of the rhythm that follows ``from_date`` (default: the date that is due)."""
        start = from_date or self.next_generation_date or date.today()
        if self.recurrence_pattern in DAYS:
            return start + timedelta(days=DAYS[self.recurrence_pattern])
        index = start.year * 12 + start.month - 1 + MONTHS[self.recurrence_pattern]
        year, month = index // 12, index % 12 + 1
        # the 29th to 31st falls on the last day of a shorter month and returns in the next long one
        return date(year, month, min(self.recurrence_day or start.day, monthrange(year, month)[1]))

    def advance(self, today: date) -> None:
        """An activity was created today: move on to the next date after today. The rhythm counts from the planned
        date, so a run that comes late (the computer was off) does not shift it; missed dates are not made up for."""
        self.last_generated_date = today
        self.skip_to(today + timedelta(days=1))

    def skip_to(self, day: date) -> None:
        """Move the next date along the rhythm until it is not before ``day``."""
        while self.next_generation_date < day:
            self.next_generation_date = self.calculate_next_generation_date(self.next_generation_date)

    def follow_date(self, was_date: date, was_pattern: RecurrencePattern) -> None:
        """After a change that names no day: a monthly rhythm that is new or got another date takes the day of that
        date. From monthly to quarterly on the same date the day stays (a 31st whose next date is a 28th)."""
        if self.recurrence_pattern in MONTHS and (self.next_generation_date != was_date or was_pattern not in MONTHS):
            self.recurrence_day = self.next_generation_date.day

    def resume(self) -> None:
        """Go on with the first date from today on: dates missed during the pause are not made up for."""
        self.skip_to(date.today())

    @property
    def is_running(self) -> bool:
        return bool(self.is_active and not self.is_archived)


@event.listens_for(RecurringActionItem, "before_insert")
def _remember_day_of_month(mapper, connection, item: RecurringActionItem) -> None:
    """A monthly template without a day keeps the day of its first date (else the 31st would stay the 28th after February)."""
    if item.recurrence_pattern in MONTHS and not item.recurrence_day and item.next_generation_date:
        item.recurrence_day = item.next_generation_date.day
