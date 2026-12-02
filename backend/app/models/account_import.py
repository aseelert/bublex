"""
Account Import Model
====================

One row per successful account import (issue #113, "account handover bundles"): which bundle was
imported (``bundle_id``, a uuid written at export time), into which account, in which mode, when,
and what happened. It is the audit trail behind the "Account import <date>" note and what lets a
preview warn "this bundle was imported before".

``account_id`` and ``audit_note_id`` become NULL when the account or the audit note is deleted
(deleting the account is a deliberate act), the row itself stays as history.

Related Files:
    - app/services/account_export_service.py: writes the rows
    - app/migrations/scripts/m0024_account_export_import.py: creates the table on upgraded databases
"""
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text, func

from app.database import Base


class AccountImport(Base):
    """An account bundle that was imported."""

    __tablename__ = "account_imports"

    id = Column(Integer, primary_key=True, index=True)
    bundle_id = Column(String, nullable=False, index=True)  # uuid of the bundle (same for every import of it)
    account_id = Column(Integer, ForeignKey("accounts.id", ondelete="SET NULL"), nullable=True, index=True)
    mode = Column(String(10), nullable=False)  # merge | replace | new
    imported_at = Column(DateTime(timezone=True), server_default=func.now())
    source_json = Column(Text, nullable=True)  # small summary: source app/instance, exported_at, schema_version, account name
    counts_json = Column(Text, nullable=True)  # {"created": {...}, "skipped_existing": {...}, "archived_by_replace": {...}}
    audit_note_id = Column(Integer, ForeignKey("notes.id", ondelete="SET NULL"), nullable=True)
