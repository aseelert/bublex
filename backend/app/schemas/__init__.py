"""Pydantic schemas for API validation and serialization."""
# Import in order to avoid circular dependencies
# Import account first (which defines AccountSummary)
from app.schemas.account import Account, AccountCreate, AccountUpdate, AccountSummary
# Then import cluster (which uses AccountSummary)
from app.schemas.cluster import Cluster, ClusterCreate, ClusterUpdate
# Then import other schemas
from app.schemas.note import Note, NoteCreate, NoteUpdate
from app.schemas.role import Role, RoleCreate, RoleUpdate
from app.schemas.person import Person, PersonCreate, PersonUpdate

# Rebuild Account model to resolve Cluster forward reference after all imports
# This must happen after both account.py and cluster.py are fully loaded
try:
    Account.model_rebuild()
except (AttributeError, ImportError, Exception):
    # If rebuild fails, it's okay - the forward reference will be resolved lazily
    pass

__all__ = [
    "Account",
    "AccountCreate",
    "AccountUpdate",
    "AccountSummary",
    "Cluster",
    "ClusterCreate",
    "ClusterUpdate",
    "Note",
    "NoteCreate",
    "NoteUpdate",
    "Role",
    "RoleCreate",
    "RoleUpdate",
    "Person",
    "PersonCreate",
    "PersonUpdate",
]
