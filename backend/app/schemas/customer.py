"""Customer schemas.

Pydantic schemas for the external customer-contact entity. Modeled closely on
the Person schemas, but `title` is FREE TEXT (no managed role list).
"""
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field


class CustomerBase(BaseModel):
    """Base customer schema."""

    name: str = Field(..., min_length=1, max_length=200)
    # Free-text job title (e.g. "CEO", "DB Engineer"). No managed role list.
    title: Optional[str] = Field(None, max_length=200, description="Free-text job title, e.g. 'CEO' or 'DB Engineer'")
    email: Optional[str] = Field(None, max_length=320)
    phone: Optional[str] = Field(None, max_length=100)
    address: Optional[str] = Field(None, max_length=500)


class CustomerCreate(CustomerBase):
    """Schema for creating a customer."""

    pass


class CustomerUpdate(BaseModel):
    """Schema for updating a customer (all fields optional)."""

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    title: Optional[str] = Field(None, max_length=200)
    email: Optional[str] = Field(None, max_length=320)
    phone: Optional[str] = Field(None, max_length=100)
    address: Optional[str] = Field(None, max_length=500)


class Customer(CustomerBase):
    """Schema for customer response."""

    id: int
    created_at: datetime
    archived_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class CustomerAccountSummary(BaseModel):
    """Minimal account info for customer assignments."""

    id: int
    name: str
    regional_zuordnung: Optional[str] = None


class CustomerWithAccounts(Customer):
    """Customer response including assigned accounts."""

    accounts: List[CustomerAccountSummary] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)
