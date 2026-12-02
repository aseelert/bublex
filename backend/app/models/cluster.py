"""
Cluster Model
=============

SQLAlchemy ORM model for account clusters/groups.

Clusters allow grouping accounts into categories (e.g., "Defense", "Mid Market", etc.).
Accounts can belong to multiple clusters (many-to-many relationship).

Fields:
    - id: Primary key
    - name: Cluster name (unique, required)
    - description: Optional description
    - created_at, updated_at: Timestamps

Relationships:
    - accounts: Many-to-many relationship with Account via account_clusters table

Related Files:
    - app/models/account.py: Account model with cluster relationship
    - app/api/clusters.py: CRUD operations for clusters
    - app/schemas/cluster.py: Pydantic schemas for API
"""
from sqlalchemy import Column, Integer, String, DateTime, Table, ForeignKey, func
from sqlalchemy.orm import relationship

from app.database import Base

# Association table for many-to-many relationship between accounts and clusters
account_clusters = Table(
    'account_clusters',
    Base.metadata,
    Column('account_id', Integer, ForeignKey('accounts.id', ondelete='CASCADE'), primary_key=True),
    Column('cluster_id', Integer, ForeignKey('clusters.id', ondelete='CASCADE'), primary_key=True),
)


class Cluster(Base):
    """Cluster model representing account groups/clusters."""

    __tablename__ = "clusters"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, unique=True, index=True)
    description = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    archived_at = Column(DateTime(timezone=True), nullable=True, index=True)  # NULL = active; set = archived (hidden, restorable)

    # Many-to-many relationship with accounts
    # Use lazy='select' to avoid eager loading issues
    accounts = relationship(
        "Account",
        secondary=account_clusters,
        back_populates="clusters",
        lazy='select'
    )

    def __repr__(self):
        return f"<Cluster(id={self.id}, name='{self.name}')>"
