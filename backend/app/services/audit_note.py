"""
Audit notes of account imports
==============================

Every successful account import writes a normal note "Account import <date>" into the target
account (see ``account_export_service``). To keep the handover trail intact such a note cannot be
deleted on its own: it carries the reserved tag ``bublex:audit`` and the note delete paths
(REST ``DELETE /api/notes/{id}``, MCP ``bublex_delete_note``) refuse with a clear message
(HTTP 409). Everything else works as for any note: it can be read, searched, edited and moved
along with its account; deleting the whole account removes it too (a deliberate act).

The marker is a tag, not a column, so the ``notes`` table is unchanged. Editing the note keeps the
tag (``api/notes.py`` re-adds it when a tags update drops it).

Related Files:
    - app/services/account_export_service.py: creates the audit notes
    - app/api/notes.py, app/api/mcp.py: delete paths that call ``ensure_note_deletable``
"""
from sqlalchemy.orm import Session

AUDIT_TAG = "bublex:audit"
LEGACY_AUDIT_TAG = "synaptik:audit"  # notes written before the rename keep this tag (no database change)
AUDIT_TAGS = (AUDIT_TAG, LEGACY_AUDIT_TAG)
AUDIT_NOTE_DELETE_MESSAGE = (
    "This note is the audit record of an account import and cannot be deleted. "
    "It documents where the data of this account came from."
)


class AuditNoteProtected(ValueError):
    """Raised by ``ensure_note_deletable`` for an audit note."""


def is_audit_note(db: Session, note_id: int) -> bool:
    """True when the note carries the reserved audit tag."""
    from app.models.note import NoteTag

    return (
        db.query(NoteTag.note_id)
        .filter(NoteTag.note_id == note_id, NoteTag.tag_name.in_(AUDIT_TAGS))
        .first()
        is not None
    )


def ensure_note_deletable(db: Session, note_id: int) -> None:
    """Raise ``AuditNoteProtected`` when the note is an import audit note."""
    if is_audit_note(db, note_id):
        raise AuditNoteProtected(AUDIT_NOTE_DELETE_MESSAGE)
