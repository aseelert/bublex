"""
Permanent delete of one note or one activity, the same way everywhere
=====================================================================

``DELETE /api/notes/{id}``, ``DELETE /api/action-items/{id}`` and the bulk delete of the archive
(``POST /api/archive/delete``, ``archive_browse.delete_archived``) call these helpers, so dependent data is cleaned
up identically (CLAUDE.md section 7). They do not commit: the caller commits once and then calls
``embedding_queue.forget_notes`` for deleted notes. Attachment files are removed only after the commit.

Note: attachment rows (files after the commit), note links in both directions (not ORM-cascaded), opportunity join
rows, then the note with its ORM-cascaded children (tags, people, versions). Activity: opportunity join rows, then
the activity with its ORM-cascaded children (people, note links).
"""
import logging
from typing import Dict, Optional

from sqlalchemy.orm import Session

from app.models.action_item import ActionItem
from app.models.note import Note
from app.models.note_image import NoteImage

logger = logging.getLogger(__name__)


def note_delete_blocker(db: Session, note_id: int) -> Optional[str]:
    """Why a note may not be deleted (the import audit note), or None."""
    from app.services.audit_note import AUDIT_NOTE_DELETE_MESSAGE, is_audit_note

    return AUDIT_NOTE_DELETE_MESSAGE if is_audit_note(db, note_id) else None


def delete_note_row(db: Session, note: Note) -> Dict[str, int]:
    """Delete one note and everything that hangs on it (no commit). Returns how many of each went with it."""
    from app.api.opportunities import purge_note_refs
    from app.models.note_link import NoteLink
    from app.services import attachment_store

    note_id = note.id
    images = db.query(NoteImage).filter(NoteImage.note_id == note_id).count()
    if images:
        logger.info("Deleting %s attachment(s) of note %s", images, note_id)
        attachment_store.delete_for_notes(db, [note_id])
    # NoteLink is not ORM-cascaded and its NOT NULL foreign keys would fail with SQLite's foreign keys off
    links = (
        db.query(NoteLink)
        .filter((NoteLink.source_note_id == note_id) | (NoteLink.target_note_id == note_id))
        .delete(synchronize_session=False)
    )
    if links:
        logger.info("Deleting %s note link(s) of note %s", links, note_id)
    refs = purge_note_refs(db, note_id)  # opportunity <-> note join rows (do not rely on FK enforcement)
    if refs:
        logger.info("Removed note %s from %s opportunity link(s)", note_id, refs)
    db.delete(note)
    return {"images_deleted": images, "note_links_deleted": links, "opportunity_refs_removed": refs}


def delete_action_item_row(db: Session, item: ActionItem) -> None:
    """Delete one activity and its links (no commit)."""
    from app.api.opportunities import purge_action_item_refs

    refs = purge_action_item_refs(db, item.id)  # opportunity <-> activity join rows
    if refs:
        logger.info("Removed action item %s from %s opportunity link(s)", item.id, refs)
    db.delete(item)
