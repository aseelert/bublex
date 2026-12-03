"""
Note Link Models
================

SQLAlchemy ORM models for bi-directional note relationships.

Models:
    - NoteLink: Many-to-many relationship between notes with link types

NoteLink Fields:
    - source_note_id: Foreign key to source note
    - target_note_id: Foreign key to target note
    - link_type: Type of relationship (related, follows, blocks, references)
    - created_at: Timestamp

Link Types:
    - 'related': General relationship between notes
    - 'follows': Target note follows/continues from source
    - 'blocks': Source note is blocked by target
    - 'references': Source note references target
    - 'duplicate': Notes are duplicates of each other
    - 'stacked': Target is stacked under source in the notes list (one parent per note, no loops;
      see app/services/note_stacks.py). Only groups the cards; content and versions stay as they are.

Related Files:
    - app/api/notes.py: CRUD operations for note links
    - app/models/note.py: Note model
    - frontend/src/components/notes/NoteGraphView.tsx: Visual graph component
"""
from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, func, UniqueConstraint
from sqlalchemy.orm import backref, relationship
import enum

from app.database import Base


class NoteLinkType(str, enum.Enum):
    """Enum for note link types."""
    RELATED = "related"        # General relationship
    FOLLOWS = "follows"        # Target follows from source
    BLOCKS = "blocks"          # Source is blocked by target
    REFERENCES = "references"  # Source references target
    DUPLICATE = "duplicate"    # Notes are duplicates
    STACKED = "stacked"        # Target is stacked under source in the notes list


class NoteLink(Base):
    """Bi-directional link between notes."""

    __tablename__ = "note_links"

    id = Column(Integer, primary_key=True, index=True)
    source_note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), nullable=False, index=True)
    target_note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), nullable=False, index=True)
    link_type = Column(String, default=NoteLinkType.RELATED.value, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    # Relationships. Links die with either note: the ORM must delete them instead of
    # nulling the NOT NULL columns when a note (or its whole account) is deleted;
    # passive_deletes leaves unloaded links to the database's ON DELETE CASCADE.
    source_note = relationship(
        "Note", foreign_keys=[source_note_id],
        backref=backref("outgoing_links", cascade="all, delete", passive_deletes=True),
    )
    target_note = relationship(
        "Note", foreign_keys=[target_note_id],
        backref=backref("incoming_links", cascade="all, delete", passive_deletes=True),
    )

    # Ensure no duplicate links
    __table_args__ = (
        UniqueConstraint('source_note_id', 'target_note_id', 'link_type', name='unique_note_link'),
    )

    def __repr__(self):
        return f"<NoteLink(source={self.source_note_id}, target={self.target_note_id}, type='{self.link_type}')>"