"""Person schemas."""
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.role import Role


class PersonBase(BaseModel):
    """Base person schema."""

    name: str = Field(..., min_length=1, max_length=200)
    # Legacy free-text role category. Kept optional for compatibility while the
    # role_id FK becomes the source of truth.
    role_type: Optional[str] = Field(
        None,
        description="Legacy role type (PascalCase canonical): CrossSalesManager, SalesProfessional, ATL, DataPlatformSales, AITechsales, DataTechsales, BusinessAutomationTechsales, SecurityTechsales, Architect",
    )
    # A person has exactly ONE role.
    role_id: Optional[int] = Field(
        None,
        description="FK to the role this person holds",
    )
    show_in_main_filter: bool = Field(
        default=False,
        description="Whether this person should appear in the main page filter dropdown",
    )
    title: Optional[str] = Field(None, max_length=200, description="Job title")
    email: Optional[str] = Field(None, max_length=320)
    phone: Optional[str] = Field(None, max_length=100)
    address: Optional[str] = Field(None, max_length=500)


class PersonCreate(PersonBase):
    """Schema for creating a person."""

    pass


class PersonUpdate(BaseModel):
    """Schema for updating a person."""

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    role_type: Optional[str] = None
    role_id: Optional[int] = None
    title: Optional[str] = Field(None, max_length=200)
    email: Optional[str] = Field(None, max_length=320)
    phone: Optional[str] = Field(None, max_length=100)
    address: Optional[str] = Field(None, max_length=500)


class Person(PersonBase):
    """Schema for person response."""

    id: int
    created_at: datetime
    archived_at: Optional[datetime] = None

    # Optional populated relationship
    role: Optional[Role] = None

    model_config = ConfigDict(from_attributes=True)


class PersonAccountSummary(BaseModel):
    """Minimal account info for person assignments."""

    id: int
    name: str
    regional_zuordnung: Optional[str] = None


class PersonWithAccounts(Person):
    """Person response including assigned accounts."""

    accounts: List[PersonAccountSummary] = Field(default_factory=list)

    model_config = ConfigDict(from_attributes=True)
