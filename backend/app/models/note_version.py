"""
Note Version Model
==================

SQLAlchemy ORM model for note version history.

This model tracks all changes to notes, allowing users to:
- View version history
- Compare versions (diff)
- Rollback to previous versions
- Track who made changes and when

Fields:
    - id: Primary key
    - note_id: Foreign key to notes
    - version_number: Sequential version number
    - title: Note title at this version
    - content: Note content at this version
    - created_by: User who created this version (optional)
    - created_at: When this version was created
    - change_summary: Optional description of changes

Relationships:
    - note → Note (many-to-one)

Usage:
    Automatically create a version when a note is updated.
    Keep last N versions (configurable, default 50).
"""
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, func
from sqlalchemy.orm import relationship

from app.database import Base


class NoteVersion(Base):
    """Note version model for tracking note history."""

    __tablename__ = "note_versions"

    id = Column(Integer, primary_key=True, index=True)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), nullable=False, index=True)
    version_number = Column(Integer, nullable=False, index=True)
    title = Column(String, nullable=False)
    content = Column(Text, nullable=True)
    created_by = Column(String, nullable=True)  # Username or user ID
    created_at = Column(DateTime(timezone=True), server_default=func.now(), index=True)
    change_summary = Column(Text, nullable=True)  # Optional description of what changed

    # Relationships
    note = relationship("Note", back_populates="versions")

    def __repr__(self):
        return f"<NoteVersion(id={self.id}, note_id={self.note_id}, version={self.version_number})>"

    class Config:
        from_attributes = True