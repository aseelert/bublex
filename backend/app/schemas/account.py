"""Account schemas."""
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.services.account_look import normalize_hex, normalize_icon_name

from app.schemas.person import Person
from app.schemas.customer import Customer


class AccountBase(BaseModel):
    """Base account schema."""

    name: str = Field(..., min_length=1, max_length=200)
    regional_zuordnung: Optional[str] = Field(None, max_length=200)
    location_city: Optional[str] = Field(None, max_length=200)
    location_address: Optional[str] = Field(None, max_length=500)
    salesforce_opportunities_link: Optional[str] = Field(None, max_length=1000)
    salesforce_opportunities_links: Optional[List[str]] = None
    salesforce_opportunities: Optional[List[dict]] = None
    icon_name: Optional[str] = Field(None, max_length=50)  # Icon name from lucide-react
    color: Optional[str] = Field(None, max_length=7)  # Background hex color code
    icon_color: Optional[str] = Field(None, max_length=7)  # Icon hex color code

    @field_validator("icon_name", mode="before", check_fields=False)
    @classmethod
    def _icon(cls, v):
        return normalize_icon_name(v)

    @field_validator("color", "icon_color", mode="before", check_fields=False)
    @classmethod
    def _hex(cls, v, info):
        return normalize_hex(v, info.field_name)
    is_personal: bool = False  # private space: left out of cross-account views unless include_private


class AccountCreate(AccountBase):
    """Schema for creating an account."""

    # IDs of persons assigned to this account (team). Each person carries its
    # own role via person.role, so assignment is person<->account only.
    assigned_person_ids: Optional[List[int]] = None
    assigned_customer_ids: Optional[List[int]] = None
    cluster_ids: Optional[List[int]] = None


class AccountUpdate(BaseModel):
    """Schema for updating an account."""

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    regional_zuordnung: Optional[str] = Field(None, max_length=200)
    location_city: Optional[str] = Field(None, max_length=200)
    location_address: Optional[str] = Field(None, max_length=500)
    salesforce_opportunities_link: Optional[str] = Field(None, max_length=1000)
    salesforce_opportunities_links: Optional[List[str]] = None
    salesforce_opportunities: Optional[List[dict]] = None
    icon_name: Optional[str] = Field(None, max_length=50)  # Icon name from lucide-react
    color: Optional[str] = Field(None, max_length=7)  # Background hex color code
    icon_color: Optional[str] = Field(None, max_length=7)  # Icon hex color code

    @field_validator("icon_name", mode="before", check_fields=False)
    @classmethod
    def _icon(cls, v):
        return normalize_icon_name(v)

    @field_validator("color", "icon_color", mode="before", check_fields=False)
    @classmethod
    def _hex(cls, v, info):
        return normalize_hex(v, info.field_name)
    is_personal: Optional[bool] = None
    assigned_person_ids: Optional[List[int]] = None
    assigned_customer_ids: Optional[List[int]] = None
    cluster_ids: Optional[List[int]] = None


class Account(AccountBase):
    """Schema for account response."""

    id: int
    created_at: datetime
    updated_at: datetime
    archived_at: Optional[datetime] = None

    # Optional populated relationships
    # Persons assigned to this account (team). Each person carries its role.
    assigned_persons: Optional[List[Person]] = None
    # External customer contacts assigned to this account.
    assigned_customers: Optional[List[Customer]] = None

    # Computed stats
    notes_count: Optional[int] = None
    open_action_items_count: Optional[int] = None
    opportunities_count: Optional[int] = None
    last_note_activity: Optional[datetime] = None

    # Optional populated relationships
    # Use string literal for forward reference - will be resolved via model_rebuild()
    clusters: Optional[List["Cluster"]] = None

    model_config = ConfigDict(from_attributes=True)


# Lazy import and rebuild function to resolve forward references
def _resolve_cluster_forward_ref():
    """Resolve Cluster forward reference after Cluster is imported."""
    try:
        from app.schemas.cluster import Cluster  # noqa: F401
        Account.model_rebuild()
    except (ImportError, AttributeError):
        pass


class AccountSummary(BaseModel):
    """Minimal account info for cluster assignments."""
    
    id: int
    name: str
    regional_zuordnung: Optional[str] = None
    
    model_config = ConfigDict(from_attributes=True)
