"""Note schemas."""
from datetime import date, datetime
from typing import List, Optional, Literal
from enum import Enum

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.person import Person
from app.schemas.customer import Customer


class MeetingType(str, Enum):
    """Enum for note types.

    Allowed values: internal, customer, onsite, email, partner, generic.
        - internal: internal note, no customer contact (default)
        - customer: customer meeting/call (remote)
        - onsite:   on-site customer meeting (captures/shows location)
        - email:    customer or partner e-mail exchange
        - partner:  meeting with business partners
        - generic:  a note with no meeting/call (no interaction)
    """
    INTERNAL = "internal"  # Internal note, no customer contact
    CUSTOMER = "customer"  # Customer meeting/call (remote)
    ONSITE = "onsite"      # On-site customer meeting (captures location)
    EMAIL = "email"        # E-mail exchange
    PARTNER = "partner"    # Meeting with business partners (consulting firms, resellers, etc.)
    GENERIC = "generic"    # A note with no meeting/call (no interaction)


class NoteBase(BaseModel):
    """Base note schema."""

    title: str = Field(..., min_length=1, max_length=500)
    content: Optional[str] = None
    due_date: Optional[date] = None
    meeting_type: MeetingType = MeetingType.INTERNAL
    is_archived: bool = False
    is_sensitive: bool = False
    location_visited: bool = False  # Kept for backward compatibility
    location_city: Optional[str] = Field(None, max_length=200)
    location_address: Optional[str] = Field(None, max_length=500)
    parent_note_id: Optional[int] = None


class NoteCreate(NoteBase):
    """Schema for creating a note."""

    position: Optional[int] = 0
    assigned_person_ids: List[int] = Field(default_factory=list)
    customer_ids: Optional[List[int]] = None
    tags: List[str] = Field(default_factory=list)


class NoteUpdate(BaseModel):
    """Schema for updating a note."""

    account_id: Optional[int] = None  # Allow changing account assignment
    title: Optional[str] = Field(None, min_length=1, max_length=500)
    content: Optional[str] = None
    due_date: Optional[date] = None
    position: Optional[int] = None
    meeting_type: Optional[MeetingType] = None
    is_sensitive: Optional[bool] = None
    location_visited: Optional[bool] = None  # Kept for backward compatibility
    location_city: Optional[str] = Field(None, max_length=200)
    location_address: Optional[str] = Field(None, max_length=500)
    parent_note_id: Optional[int] = None
    assigned_person_ids: Optional[List[int]] = None
    customer_ids: Optional[List[int]] = None
    tags: Optional[List[str]] = None
    # Optimistic locking: the updated_at the client loaded. A different stored value gives 409.
    expected_updated_at: Optional[str] = None
    # "Keep my version" after a 409: the text being replaced always goes into the version history (no 90-second throttle).
    overwrite: bool = False


class Note(NoteBase):
    """Schema for note response."""

    id: int
    account_id: int
    position: int
    # Response uses a plain string so reads never fail on legacy/arbitrary
    # stored values (e.g. pre-migration 'online'/'onsite').
    meeting_type: str = MeetingType.INTERNAL.value
    created_at: datetime
    updated_at: datetime
    is_pinned: bool = False  # change it with PUT /notes/{id}/pin and /unpin
    embedding_ready: Optional[bool] = None
    # Background indexing state: pending / indexed / failed (None = never tracked)
    embedding_status: Optional[str] = None

    # Optional populated relationships
    assigned_persons: List[Person] = Field(default_factory=list)
    assigned_customers: Optional[List[Customer]] = Field(default_factory=list)
    tags: List[str] = Field(default_factory=list)
    parent_note: Optional["Note"] = None

    model_config = ConfigDict(from_attributes=True)


# Update forward reference
Note.model_rebuild()


class MetadataSuggestRequest(BaseModel):
    """Text and current selection of a note being edited; used by POST /notes/suggest-metadata."""
    title: Optional[str] = None
    content: Optional[str] = None
    # Limits people and customers to this account's team and contacts (like the editor pickers).
    account_id: Optional[int] = None
    tags: List[str] = Field(default_factory=list)
    assigned_person_ids: List[int] = Field(default_factory=list)
    customer_ids: List[int] = Field(default_factory=list)


class TagSuggestion(BaseModel):
    tag: str
    source: Literal["product", "competitor", "existing_tag", "keyword"]


class EntitySuggestion(BaseModel):
    id: int
    name: str
    match: Literal["name", "first_name"]


class MetadataSuggestions(BaseModel):
    tags: List[TagSuggestion] = Field(default_factory=list)
    people: List[EntitySuggestion] = Field(default_factory=list)
    customers: List[EntitySuggestion] = Field(default_factory=list)
