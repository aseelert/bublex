"""Action item schemas."""
from datetime import date, time
from typing import Optional, List
from pydantic import BaseModel, ConfigDict, model_validator

from app.models.action_item import ActionItemStatus
from app.schemas.customer import Customer


def check_due_times(due_date, due_time, due_end_time) -> None:
    """Raise ValueError for impossible combinations (shared by the REST schema and the MCP tools)."""
    if due_end_time is not None and due_time is None:
        raise ValueError("due_end_time needs due_time")
    if due_time is not None and due_date is None:
        raise ValueError("due_time needs due_date")
    if due_time is not None and due_end_time is not None and due_end_time <= due_time:
        raise ValueError("due_end_time must be after due_time")


class ActionItemBase(BaseModel):
    """Base action item schema."""
    title: str
    description: Optional[str] = None
    status: ActionItemStatus = ActionItemStatus.OPEN
    assigned_person_ids: Optional[List[int]] = None  # Multiple persons support
    customer_ids: Optional[List[int]] = None  # Multiple external customer contacts
    due_date: Optional[date] = None
    due_time: Optional[time] = None  # Start time on due_date; null = whole day
    due_end_time: Optional[time] = None  # End time, needs due_time and must be after it
    include_in_calendar: bool = True  # False: kept out of the calendar feed and its .ics (the due date still works)
    note_ids: Optional[List[int]] = None  # Multiple notes support

    @model_validator(mode="after")
    def _check_times(self):
        check_due_times(self.due_date, self.due_time, self.due_end_time)
        return self


class ActionItemCreate(ActionItemBase):
    """Action item creation schema.

    ``account_id`` may be omitted/null for general activities; they are stored
    on the configurable default account (see app/services/default_account.py).
    """
    account_id: Optional[int] = None


class ActionItemUpdate(BaseModel):
    """Action item update schema."""
    account_id: Optional[int] = None  # Allow changing account assignment
    title: Optional[str] = None
    description: Optional[str] = None
    status: Optional[ActionItemStatus] = None
    assigned_person_ids: Optional[List[int]] = None  # Multiple persons support
    customer_ids: Optional[List[int]] = None  # Multiple external customer contacts
    due_date: Optional[date] = None
    due_time: Optional[time] = None
    due_end_time: Optional[time] = None
    include_in_calendar: Optional[bool] = None
    note_ids: Optional[List[int]] = None  # Multiple notes support
    position: Optional[int] = None
    is_archived: Optional[bool] = None  # Archive/unarchive (archived_at is maintained by the API)
    expected_updated_at: Optional[str] = None  # Optimistic locking: the updated_at the client loaded; a different stored value gives 409


class Person(BaseModel):
    """Person schema for action items."""
    id: int
    name: str
    role_type: Optional[str] = None

    model_config = ConfigDict(from_attributes=True)


class NoteInfo(BaseModel):
    """Note info schema for action items."""
    id: int
    title: str
    account_id: int

    model_config = ConfigDict(from_attributes=True)


class ActionItem(ActionItemBase):
    """Action item response schema."""
    id: int
    account_id: int
    position: int
    is_archived: bool = False
    archived_at: Optional[str] = None
    archived_by: Optional[str] = None  # 'user' | 'auto'
    completed_at: Optional[str] = None
    auto_archive_exempt: bool = False
    created_at: str
    updated_at: str
    assigned_persons: Optional[List[Person]] = None  # List of assigned persons
    assigned_person_ids: Optional[List[int]] = None  # List of person IDs
    assigned_customers: Optional[List[Customer]] = None  # List of customer contacts
    customer_ids: Optional[List[int]] = None  # List of customer IDs
    note_ids: Optional[List[int]] = None  # List of note IDs
    notes: Optional[List[NoteInfo]] = None  # List of note details

    model_config = ConfigDict(from_attributes=True)
