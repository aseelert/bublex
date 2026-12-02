"""
Person Model
============

SQLAlchemy ORM model for team members/persons.

Fields:
    - id: Primary key
    - name: Person's full name (required)
    - role_type: Role category (e.g., "Cross Sales Manager", "Tech Sales", "Architect")
    - created_at: Timestamp

Relationships:
    - role: The single Role this person holds (via role_id FK)
    - accounts: Accounts this person is assigned to (team), via the
      person_accounts join table. The person's role on every assigned account
      is always person.role.

Relationships (to Notes and Action Items):
    - note_assignments → NoteAssignment: Notes this person is assigned to
    - action_item_assignments → ActionItemPerson: Action items assigned to person

Related Files:
    - app/api/persons.py: CRUD operations for persons
    - app/models/account.py: Accounts reference persons by role
    - app/models/note.py: NoteAssignment links notes to persons
    - app/models/action_item.py: ActionItemPerson links items to persons
    - app/services/csv_import_service.py: Imports persons from CSV

Role Types (from CSV import):
    Cross Sales Manager, Sales Professional, ATL, Data Platform Sales,
    AI Techsales, Data Techsales, Business Automation Techsales,
    Security Techsales, Architect

Used In Embeddings:
    Person names are included in note embeddings for semantic search:
    - assigned_persons: Persons directly assigned to the note
    - account_persons: All persons assigned to the account
"""
from sqlalchemy import Column, Integer, String, DateTime, Boolean, ForeignKey, func
from sqlalchemy.orm import relationship

from app.database import Base


class Person(Base):
    """Person model representing team members with roles."""

    __tablename__ = "persons"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, index=True)
    # Legacy free-text role category. Kept for one release as the backfill
    # source for role_id; do NOT drop yet. Nullable because role_id is now the
    # source of truth and persons can be created with only a role_id (or none).
    role_type = Column(
        String,
        nullable=True,
        index=True,
    )
    # A person has exactly ONE role (FK -> roles.id).
    role_id = Column(Integer, ForeignKey("roles.id"), nullable=True, index=True)
    show_in_main_filter = Column(Boolean, default=False, nullable=False, index=True)
    # Contact details, same as a customer contact (all optional)
    title = Column(String, nullable=True)
    email = Column(String, nullable=True)
    phone = Column(String, nullable=True)
    address = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    archived_at = Column(DateTime(timezone=True), nullable=True, index=True)  # NULL = active; set = archived (hidden, restorable)

    # Relationships
    role = relationship("Role", back_populates="persons")

    # Many-to-many relationship with accounts (team assignment) via person_accounts
    # Use lazy='select' to avoid eager loading issues if table doesn't exist
    accounts = relationship(
        "Account",
        secondary="person_accounts",  # String reference - SQLAlchemy will resolve it
        back_populates="assigned_persons",
        lazy='select'
    )

    note_assignments = relationship("NoteAssignment", back_populates="person", cascade="all, delete-orphan")
    action_item_assignments = relationship("ActionItemPerson", back_populates="person", cascade="all, delete-orphan")

    def __repr__(self):
        return f"<Person(id={self.id}, name='{self.name}', role_type='{self.role_type}')>"
