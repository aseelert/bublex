"""
Role Model
==========

SQLAlchemy ORM model for person roles.

A Person has exactly ONE role. Roles describe the function a person performs
on the accounts they are assigned to (e.g., "CrossSalesManager", "Architect").

Fields:
    - id: Primary key
    - name: Role name (unique, required)
    - description: Optional description
    - color: Optional background hex color code (e.g., "#00634B")
    - icon_name: Optional icon name from lucide-react (e.g., "Building2")
    - created_at, updated_at: Timestamps

Relationships:
    - persons: One-to-many relationship with Person via persons.role_id

Related Files:
    - app/models/person.py: Person model with role relationship
    - app/api/roles.py: CRUD operations for roles
    - app/schemas/role.py: Pydantic schemas for API
"""
from sqlalchemy import Column, Integer, String, DateTime, func
from sqlalchemy.orm import relationship

from app.database import Base


class Role(Base):
    """Role model representing person roles."""

    __tablename__ = "roles"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, unique=True, index=True)
    description = Column(String, nullable=True)
    color = Column(String, nullable=True)  # Background hex color code (e.g., "#00634B")
    icon_name = Column(String, nullable=True)  # Icon name from lucide-react (e.g., "Building2")
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    # One-to-many relationship with persons
    persons = relationship(
        "Person",
        back_populates="role",
        lazy="select",
    )

    def __repr__(self):
        return f"<Role(id={self.id}, name='{self.name}')>"
