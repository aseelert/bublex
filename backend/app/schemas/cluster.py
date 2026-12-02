"""Cluster schemas."""
from datetime import datetime
from typing import List, Optional

from pydantic import BaseModel, ConfigDict, Field

# Import AccountSummary at runtime (not TYPE_CHECKING) since it's used in the schema
from app.schemas.account import AccountSummary


class ClusterBase(BaseModel):
    """Base cluster schema."""

    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=500)


class ClusterCreate(ClusterBase):
    """Schema for creating a cluster."""

    account_ids: Optional[List[int]] = None


class ClusterUpdate(BaseModel):
    """Schema for updating a cluster."""

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=500)
    account_ids: Optional[List[int]] = None


class Cluster(ClusterBase):
    """Schema for cluster response."""

    id: int
    created_at: datetime
    updated_at: datetime
    archived_at: Optional[datetime] = None

    # Optional populated relationships
    accounts: Optional[List[AccountSummary]] = None

    model_config = ConfigDict(from_attributes=True)


# After Cluster is defined, try to rebuild Account to resolve forward references
try:
    from app.schemas.account import Account, _resolve_cluster_forward_ref
    _resolve_cluster_forward_ref()
except (ImportError, AttributeError):
    # Account not loaded yet or function doesn't exist - will be handled elsewhere
    pass
