"""
Recently deleted notes
======================

Deleting a note (``DELETE /api/notes/{id}``, ``bublex_delete_note``) sets ``notes.deleted_at``. The note keeps its text,
files, versions, links, people, tags and pin and is hidden everywhere (app/models/note_visibility.py) until it is
restored or deleted for good. Nothing leaves the bin by itself. Its vectors are removed at once and made again on restore.

The feature flag ``recently_deleted`` (off by default) only decides what deleting does when the caller does not say: off, a note is deleted for
good as before. A note in the bin still is a note of this database, so it counts for the free note limit until it is
deleted for good; that is why the flag is off by default (deleting frees room, docs/settings/sponsorship.md).
"""
import logging
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.database import including_deleted_notes
from app.models.note import Note
from app.models.note_link import NoteLink
from app.services import entity_history, image_refs, permanent_delete
from app.services.embedding_queue import forget_notes, requeue_notes

logger = logging.getLogger(__name__)

MAX_IDS = 200


class NoteNotFound(LookupError):
    pass


class NoteProtected(ValueError):
    """The audit note of an account import cannot be deleted."""


def _record(db: Session, note: Note, action: str) -> None:
    entity_history.record(db, "note", note.id, action, label=entity_history.label_of("note", note), account_id=note.account_id)


def delete_note(db: Session, note_id: int, permanent: Optional[bool] = None) -> Dict[str, Any]:
    """Delete one note and commit. ``recently_deleted`` in the answer says whether it can be restored.

    ``permanent`` None: the feature flag decides. False: always to Recently deleted. True: for good, also a note that is
    in Recently deleted already.
    """
    from app.features import is_enabled

    with including_deleted_notes(db):
        note = db.query(Note).filter(Note.id == note_id).first()
        if note is None or (note.deleted_at is not None and not permanent):
            raise NoteNotFound("Note not found")
        blocker = permanent_delete.note_delete_blocker(db, note_id)
        if blocker:
            raise NoteProtected(blocker)
        if permanent is None:
            permanent = not is_enabled(db, "recently_deleted")
        result: Dict[str, Any] = {"recently_deleted": not permanent}
        if permanent:
            result.update(permanent_delete.delete_note_row(db, note))
        else:
            image_refs.rehome_shared_images(db, [note_id], live_only=True)
            db.flush()
            # raw SQL: deleting is not an edit, updated_at stays
            db.execute(text("UPDATE notes SET deleted_at = :now WHERE id = :id"), {"now": datetime.utcnow(), "id": note_id})
            _record(db, note, "delete")
        db.commit()
    result["embedding_deleted"] = forget_notes([note_id])  # after the commit; never raises
    return result


def _drop_outdated_stack_links(db: Session, note_id: int) -> None:
    """A note lies under one note only, and never in a loop. What was stacked under the deleted note may have been
    stacked elsewhere meanwhile: that newer place wins."""
    from app.services.note_stacks import STACKED, ancestors

    for link in db.query(NoteLink).filter(NoteLink.source_note_id == note_id, NoteLink.link_type == STACKED).all():
        elsewhere = (
            db.query(NoteLink.id)
            .join(Note, Note.id == NoteLink.source_note_id)
            .filter(NoteLink.target_note_id == link.target_note_id, NoteLink.link_type == STACKED,
                    NoteLink.source_note_id != note_id, Note.deleted_at.is_(None))
            .first()
        )
        if elsewhere or link.target_note_id in ancestors(db, note_id):
            db.delete(link)
            db.flush()


def restore_notes(db: Session, ids: Iterable[int]) -> List[Dict[str, Any]]:
    """Bring notes back exactly as they were (one transaction, one result per id)."""
    results: List[Dict[str, Any]] = []
    restored: List[int] = []
    with including_deleted_notes(db):
        for note_id in dict.fromkeys(ids):
            note = db.query(Note).filter(Note.id == note_id, Note.deleted_at.is_not(None)).first()
            if note is None:
                results.append({"id": note_id, "status": "failed", "reason": "not in Recently deleted"})
                continue
            _drop_outdated_stack_links(db, note_id)
            db.execute(text("UPDATE notes SET deleted_at = NULL WHERE id = :id"), {"id": note_id})
            image_refs.claim_free_images(db, note)  # a picture it shares may belong to a note that is still deleted
            db.flush()
            _record(db, note, "restore")
            restored.append(note_id)
            results.append({"id": note_id, "status": "ok"})
        db.commit()
    requeue_notes(db, restored)
    return results
