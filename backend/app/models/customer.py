"""
Customer Model
==============

SQLAlchemy ORM model for EXTERNAL customer contacts.

Modeled closely on the Person entity, but represents an external customer
contact rather than an internal team member. There is NO managed role list:
the `title` field is free text (e.g. "CEO", "DB Engineer").

Fields:
    - id: Primary key
    - name: Customer contact full name (required)
    - title: Free-text job title (nullable, e.g. "CEO", "DB Engineer")
    - email: Contact email (nullable)
    - phone: Contact phone (nullable)
    - address: Contact address (nullable)
    - created_at: Timestamp

Relationships (all many-to-many, mirroring the Person joins):
    - accounts: Accounts this customer is assigned to, via customer_accounts
      (mirrors person_accounts).
    - notes: Notes this customer is assigned to, via note_customers
      (mirrors NoteAssignment note<->person).
    - action_items: Action items this customer is assigned to, via
      action_item_customers (mirrors ActionItemPerson).

Related Files:
    - app/api/customers.py: CRUD operations for customers
    - app/schemas/customer.py: Pydantic schemas for API
    - app/models/account.py: Account.assigned_customers back-relationship
    - app/models/note.py: Note.assigned_customers back-relationship
    - app/models/action_item.py: ActionItem.assigned_customers back-relationship
    - app/database.py: _ensure_customers_tables() idempotent migration
"""
from sqlalchemy import Column, Integer, String, DateTime, Index, Table, ForeignKey, func
from sqlalchemy.orm import relationship

from app.database import Base


# Association table: customers <-> accounts (mirrors person_accounts).
customer_accounts = Table(
    'customer_accounts',
    Base.metadata,
    Column('customer_id', Integer, ForeignKey('customers.id', ondelete='CASCADE'), primary_key=True),
    Column('account_id', Integer, ForeignKey('accounts.id', ondelete='CASCADE'), primary_key=True),
)

# Association table: notes <-> customers (mirrors note_assignments / NoteAssignment).
note_customers = Table(
    'note_customers',
    Base.metadata,
    Column('note_id', Integer, ForeignKey('notes.id', ondelete='CASCADE'), primary_key=True),
    Column('customer_id', Integer, ForeignKey('customers.id', ondelete='CASCADE'), primary_key=True),
    Index('ix_note_customers_customer_id', 'customer_id'),  # "notes of customer X"
)

# Association table: action_items <-> customers (mirrors action_item_persons / ActionItemPerson).
action_item_customers = Table(
    'action_item_customers',
    Base.metadata,
    Column('action_item_id', Integer, ForeignKey('action_items.id', ondelete='CASCADE'), primary_key=True),
    Column('customer_id', Integer, ForeignKey('customers.id', ondelete='CASCADE'), primary_key=True),
    Index('ix_action_item_customers_customer_id', 'customer_id'),  # "activities of customer X"
)


class Customer(Base):
    """Customer contact model representing external customer contacts."""

    __tablename__ = "customers"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, index=True)
    # Free-text job title (e.g. "CEO", "DB Engineer"). No managed role list.
    title = Column(String, nullable=True)
    email = Column(String, nullable=True, index=True)
    phone = Column(String, nullable=True)
    address = Column(String, nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    archived_at = Column(DateTime(timezone=True), nullable=True, index=True)  # NULL = active; set = archived (hidden, restorable)

    # Many-to-many relationship with accounts via customer_accounts.
    # Use lazy='select' to avoid eager loading issues if table doesn't exist.
    accounts = relationship(
        "Account",
        secondary=customer_accounts,
        back_populates="assigned_customers",
        lazy='select',
    )

    # Many-to-many relationship with notes via note_customers.
    notes = relationship(
        "Note",
        secondary=note_customers,
        back_populates="assigned_customers",
        lazy='select',
    )

    # Many-to-many relationship with action items via action_item_customers.
    action_items = relationship(
        "ActionItem",
        secondary=action_item_customers,
        back_populates="assigned_customers",
        lazy='select',
    )

    def __repr__(self):
        return f"<Customer(id={self.id}, name='{self.name}', title='{self.title}')>"
