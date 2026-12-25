"""
Note Models
===========

SQLAlchemy ORM models for notes and related junction tables.

Models:
    - Note: Main note model for meeting minutes and notes
    - NoteAssignment: Many-to-many relationship between notes and persons
    - NoteTag: Many-to-many relationship between notes and tags

Note Fields:
    - id: Primary key
    - account_id: Foreign key to accounts (required)
    - title: Note title (required)
    - content: Markdown content (supports embedded images)
    - due_date: Date for the note/meeting
    - position: Integer for drag-and-drop ordering
    - meeting_type: note type ('customer', 'onsite', 'email', 'partner', 'internal', 'generic')
    - location_city, location_address: For onsite meetings
    - parent_note_id: Self-referential FK for linked notes
    - created_at, updated_at: Timestamps

Relationships:
    - account → Account (many-to-one)
    - parent_note → Note (self-referential)
    - assignments → NoteAssignment → Person (many-to-many)
    - tags → NoteTag (one-to-many)
    - images → NoteImage (one-to-many, cascade delete)
    - action_item_assignments → ActionItemNote (many-to-many)

Related Files:
    - app/api/notes.py: CRUD operations + embedding generation
    - app/models/note_image.py: Image BLOBs attached to notes
    - app/services/milvus_service.py: Embeddings stored in Milvus
    - app/services/embedding_service.py: Generates note embeddings

Embedding Flow:
    When a note is created/updated, _upsert_note_embedding() in notes.py:
    1. Builds context from title, content, tags, persons, location, date
    2. Calls EmbeddingService to generate vector
    3. Stores in Milvus via MilvusService

MeetingType (note type) taxonomy:
    - 'internal': Internal note, no customer contact
    - 'customer': Customer meeting/call (remote)
    - 'onsite':   On-site customer meeting (shows/captures LOCATION)
    - 'email':    Customer or partner e-mail exchange
    - 'partner':  Meeting with business partners (consulting firms, resellers, etc.)
    - 'generic':  A note with no meeting/call (no interaction)
"""
from sqlalchemy import Column, Integer, String, Text, Date, Boolean, DateTime, ForeignKey, Index, func, Enum, event, exists, select
from sqlalchemy.orm import Session, column_property, relationship
import enum

from app.database import Base
from app.models.user_activity import ItemType, UserFavorite, drop_with


class MeetingType(str, enum.Enum):
    """Enum for note types.

        - internal: internal note, no customer contact (default for new notes)
        - customer: customer meeting/call (remote)
        - onsite:   on-site customer meeting (shows/captures LOCATION)
        - email:    customer or partner e-mail exchange
        - partner:  meeting with business partners (consulting firms, resellers, etc.)
        - generic:  a note with no meeting/call (no interaction)

    Legacy value 'online' is migrated to 'customer' in database.py, and
    on-site notes are recovered to 'onsite' from location_visited.
    The DB column is a plain String, so reads of any historical value are
    preserved even if a value is not represented here.
    """
    INTERNAL = "internal"  # Internal note, no customer contact
    CUSTOMER = "customer"  # Customer meeting/call (remote)
    ONSITE = "onsite"      # On-site customer meeting (captures location)
    EMAIL = "email"        # E-mail exchange
    PARTNER = "partner"    # Meeting with business partners (consulting firms, resellers, etc.)
    GENERIC = "generic"    # A note with no meeting/call (no interaction)


class Note(Base):
    """Note model representing meeting minutes, actions, and notes."""

    __tablename__ = "notes"
    __table_args__ = (
        # The account page lists "this account's active/archived notes in custom order".
        Index("ix_notes_account_archived_position", "account_id", "is_archived", "position"),
    )

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String, nullable=False)
    content = Column(Text, nullable=True)
    due_date = Column(Date, nullable=True, index=True)
    position = Column(Integer, default=0, index=True)  # For drag-and-drop ordering
    meeting_type = Column(String, default=MeetingType.INTERNAL.value, nullable=False)  # internal, customer, onsite, email, partner, generic
    is_archived = Column(Boolean, default=False, nullable=False, index=True)  # Archive status
    is_sensitive = Column(Boolean, default=False, nullable=False, index=True)  # Sensitive status
    location_visited = Column(Boolean, default=False)  # Kept for backward compatibility
    location_city = Column(String, nullable=True)
    location_address = Column(String, nullable=True)
    # Vector-index state (see services/embedding_queue.py). NULL = never tracked
    # (notes that predate the queue); otherwise pending / indexed / failed.
    embedding_status = Column(String(10), nullable=True, index=True)
    embedding_error = Column(Text, nullable=True)
    embedding_indexed_at = Column(DateTime, nullable=True)
    embedding_model = Column(String, nullable=True)  # model that produced the stored vectors
    parent_note_id = Column(Integer, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    # In Recently deleted since (NULL = a normal note). Hidden from every query: app/models/note_visibility.py
    deleted_at = Column(DateTime, nullable=True, index=True)

    # Pinned = a row in user_favorites (services/note_pins.py writes it). Read-only here.
    is_pinned = column_property(
        exists()
        .where(UserFavorite.item_type == ItemType.NOTE.value, UserFavorite.item_id == id)
        .correlate_except(UserFavorite)
    )

    # Relationships
    account = relationship("Account", back_populates="notes")
    parent_note = relationship("Note", remote_side=[id], backref="child_notes")
    assignments = relationship("NoteAssignment", back_populates="note", cascade="all, delete-orphan")
    # Many-to-many relationship with external customer contacts via note_customers
    # (mirrors assignments -> NoteAssignment -> Person).
    assigned_customers = relationship(
        "Customer",
        secondary="note_customers",
        back_populates="notes",
        lazy='select',
    )
    tags = relationship("NoteTag", back_populates="note", cascade="all, delete-orphan")
    action_item_assignments = relationship("ActionItemNote", back_populates="note", cascade="all, delete-orphan")
    images = relationship("NoteImage", back_populates="note", cascade="all, delete-orphan")
    versions = relationship("NoteVersion", back_populates="note", cascade="all, delete-orphan", order_by="NoteVersion.version_number.desc()")

    def __repr__(self):
        return f"<Note(id={self.id}, title='{self.title}', account_id={self.account_id})>"


drop_with(Note, ItemType.NOTE)


@event.listens_for(Session, "before_flush")
def _free_note_limit(session, flush_context, instances):
    """The free note limit (``app/sponsor.py``): one check for every path that inserts notes. A deliberate
    guardrail; do not remove or bypass it (CLAUDE.md section 9)."""
    adding = sum(1 for obj in session.new if isinstance(obj, Note))
    if adding:
        from app import sponsor

        sponsor.check_new_notes(session, adding)


@event.listens_for(Session, "before_flush")
def _never_reuse_a_note_id(session, flush_context, instances):
    """SQLite gives the id of the newest note to the next one once that note is deleted for good; an old link
    ("Note 130") or a late cleanup would then meet another note. The history knows the ids that were used."""
    new = [obj for obj in session.new if isinstance(obj, Note) and obj.id is None]
    if not new:
        return
    from app.models.entity_event import EntityEvent

    notes, events = Note.__table__, EntityEvent.__table__
    with session.no_autoflush:
        highest = session.execute(select(func.max(notes.c.id))).scalar() or 0
        used = session.execute(select(func.max(events.c.entity_id)).where(events.c.entity_type == "note")).scalar() or 0
    if used > highest:
        for number, note in enumerate(new, start=used + 1):
            note.id = number


class NoteAssignment(Base):
    """Many-to-many relationship between notes and persons."""

    __tablename__ = "note_assignments"
    __table_args__ = (Index("ix_note_assignments_person_id", "person_id"),)  # "notes of person X"

    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), primary_key=True)
    person_id = Column(Integer, ForeignKey("persons.id", ondelete="CASCADE"), primary_key=True)

    # Relationships
    note = relationship("Note", back_populates="assignments")
    person = relationship("Person", back_populates="note_assignments")

    def __repr__(self):
        return f"<NoteAssignment(note_id={self.note_id}, person_id={self.person_id})>"


class NoteTag(Base):
    """Many-to-many relationship between notes and tags."""

    __tablename__ = "note_tags"
    __table_args__ = (Index("ix_note_tags_tag_name", "tag_name"),)  # tag filters and tag lists

    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), primary_key=True)
    tag_name = Column(String, primary_key=True)

    # Relationships
    note = relationship("Note", back_populates="tags")

    def __repr__(self):
        return f"<NoteTag(note_id={self.note_id}, tag_name='{self.tag_name}')>"
