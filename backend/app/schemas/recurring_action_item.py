"""Pydantic schemas for recurring action items."""
from datetime import date, datetime
from typing import Optional
from pydantic import BaseModel, Field

from app.models.recurring_action_item import RecurrencePattern


class RecurringActionItemBase(BaseModel):
    """Base schema for recurring action items."""
    title: str = Field(..., min_length=1, max_length=500)
    description: Optional[str] = None
    recurrence_pattern: RecurrencePattern
    recurrence_day: Optional[int] = Field(None, ge=0, le=31)
    is_active: bool = True
    is_archived: bool = False  # Archived templates stop generating; generated activities are kept


class RecurringActionItemCreate(RecurringActionItemBase):
    """Schema for creating a recurring action item."""
    account_id: int
    next_generation_date: Optional[date] = None  # If not provided, will be calculated


class RecurringActionItemUpdate(BaseModel):
    """Schema for updating a recurring action item."""
    title: Optional[str] = Field(None, min_length=1, max_length=500)
    description: Optional[str] = None
    recurrence_pattern: Optional[RecurrencePattern] = None
    recurrence_day: Optional[int] = Field(None, ge=0, le=31)
    is_active: Optional[bool] = None
    is_archived: Optional[bool] = None
    next_generation_date: Optional[date] = None


class RecurringActionItem(RecurringActionItemBase):
    """Schema for recurring action item response."""
    id: int
    account_id: int
    last_generated_date: Optional[date] = None
    next_generation_date: date
    created_at: datetime
    updated_at: datetime

    class Config:
        from_attributes = True