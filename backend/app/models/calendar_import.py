"""
Calendar Import Model
=====================

One row per meeting note created from an ``.ics`` event (BL-036): the event's UID is remembered so
importing the same event again is recognised as a duplicate. Rows disappear with their note
(ON DELETE CASCADE), so a note deleted on purpose can be imported again.

Related Files:
    - app/services/calendar_import.py: parsing, contact suggestions and note creation
    - app/api/calendar.py: REST endpoints
    - app/migrations/scripts/m0020_calendar_imports.py: creates the table on upgraded databases
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, func

from app.database import Base


class CalendarImport(Base):
    """A calendar event that was turned into a note."""

    __tablename__ = "calendar_imports"

    id = Column(Integer, primary_key=True, index=True)
    uid = Column(String, nullable=False, index=True)  # the event's UID (or "noid:<hash>" when it has none)
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), nullable=True, index=True)
    summary = Column(String, nullable=True)
    source = Column(String(10), nullable=False, default="upload")  # upload | paste | mcp
    imported_at = Column(DateTime(timezone=True), server_default=func.now())
