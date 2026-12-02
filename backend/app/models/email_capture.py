"""
Email Capture Models
====================

Two small tables behind "Email capture" (BL-037, import of ``.eml`` files / pasted e-mails).

``email_captures``
    One row per processed e-mail: the normalised Message-ID (duplicate detection), the note it
    created, where it came from (upload / paste / mcp / watcher) and the outcome. Rows of a
    deleted note disappear with it (ON DELETE CASCADE), so a note that was deleted on purpose
    can be captured again.

``email_capture_settings``
    Singleton row (id=1): the folder the optional watcher reads, the account its notes go to
    and a summary of the last watcher run (JSON text, shown in Settings).

Related Files:
    - app/services/email_capture.py: parsing, contact matching and note creation
    - app/services/email_watcher.py: the optional folder watcher
    - app/api/email_capture.py: REST endpoints
    - app/migrations/scripts/m0017_email_capture.py: creates the tables on upgraded databases
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text, func

from app.database import Base


class EmailCapture(Base):
    """A processed e-mail (imported, skipped as duplicate, or failed)."""

    __tablename__ = "email_captures"

    id = Column(Integer, primary_key=True, index=True)
    message_id = Column(String, nullable=False, index=True)  # normalised Message-ID, or "noid:<sha256>"
    note_id = Column(Integer, ForeignKey("notes.id", ondelete="CASCADE"), nullable=True, index=True)
    subject = Column(String, nullable=True)
    from_address = Column(String, nullable=True)
    source = Column(String(10), nullable=False, default="upload")  # upload | paste | mcp | watcher
    filename = Column(String, nullable=True)
    status = Column(String(10), nullable=False, default="imported")  # imported | duplicate | failed
    detail = Column(Text, nullable=True)
    captured_at = Column(DateTime(timezone=True), server_default=func.now())


class EmailCaptureSettings(Base):
    """Email capture settings (singleton, id=1)."""

    __tablename__ = "email_capture_settings"

    id = Column(Integer, primary_key=True, index=True)
    watch_folder = Column(String, nullable=True)
    default_account_id = Column(Integer, ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True)
    last_run_at = Column(DateTime(timezone=True), nullable=True)
    last_run_summary = Column(Text, nullable=True)  # JSON: {imported, duplicates, failed, items: [...]}
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
