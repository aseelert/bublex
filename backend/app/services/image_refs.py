"""
Which note still needs a picture
================================

A picture in a note is a ``note_images`` row that belongs to one note (``note_id``), but its address
``/api/images/{id}`` can be in the text of several notes (copied text) and in saved versions. The row may go only
when nothing shows it any more. Everything that drops pictures asks here first:

- ``sync_note_images``: after a note's text was saved.
- ``claim_free_images``: after a note came back from Recently deleted.
- ``rehome_shared_images``: before notes are deleted, so a picture another note uses moves to that note.
- ``only_in_history``: SQL condition for pictures that are kept for the version history only; the picture lists
  and the account export leave them out.

Pictures that came as a file (**Attach file**, an e-mail) belong to the note like any other attachment, whether the
text shows them or not; only pictures pasted into the text go with the text (``is_pasted``).

Notes in *Recently deleted* count too: a picture only they need stays for a restore. But a picture that belongs to such
a note is hidden with it, so one that another note shows moves to that note.

Attached files (``kind='file'``) never appear in the text and are not touched. Nothing here commits. Sessions run
with ``autoflush=False``, so pending changes are flushed before the database is searched.
"""
import logging
import re
from typing import Dict, Iterable, Optional, Set

from sqlalchemy import and_, exists, func, not_, or_, select
from sqlalchemy.orm import Session

from app.database import sees_deleted_notes
from app.models.note import Note
from app.models.note_image import NoteImage
from app.models.note_version import NoteVersion

logger = logging.getLogger(__name__)

_IMAGE_URL = re.compile(r"/api/images/([a-f0-9-]{36})", re.IGNORECASE)
_MAX_LIKES = 50  # up to this many pictures are searched by id, more by reading every text with a picture


def image_ids_in(content: Optional[str]) -> Set[str]:
    """The ids of the pictures a text shows."""
    return {image_id.lower() for image_id in _IMAGE_URL.findall(content or "")}


def is_picture():
    """SQL condition: a picture, not an attached file."""
    return func.coalesce(NoteImage.kind, "image") != "file"


def is_pasted():
    """SQL condition: a picture pasted into the text. Only an uploaded file keeps its own name."""
    return and_(is_picture(), NoteImage.original_filename.is_(None))


def _find_users(db: Session, image_ids: Set[str], skip_note_ids: Iterable[int] = (), prefer: Optional[int] = None,
                live_only: bool = False) -> Dict[str, int]:
    """For each picture a note that needs it: one that shows it now, else one with it in a saved version
    (``prefer`` first), else the same among the notes in Recently deleted."""
    skip = set(skip_note_ids)
    users: Dict[str, int] = {}
    shows, had = (Note.id, Note.content), (NoteVersion.note_id, NoteVersion.content)
    live, deleted = Note.deleted_at.is_(None), Note.deleted_at.is_not(None)
    for (id_column, text_column), which in ((shows, live), (had, live), (shows, deleted), (had, deleted))[:2 if live_only else 4]:
        missing = image_ids - users.keys()
        if not missing:
            break
        needles = missing if len(missing) <= _MAX_LIKES else {"/api/images/"}
        rows = db.query(id_column, text_column).filter(or_(*(text_column.contains(n) for n in needles)))
        rows = rows.filter(id_column.in_(select(Note.id).where(which)))
        for note_id, content in rows.order_by(id_column != (prefer or 0), id_column):
            if note_id not in skip:
                for image_id in image_ids_in(content) & missing:
                    users.setdefault(image_id, note_id)
    return users


def _move(db: Session, image: NoteImage, note_id: int) -> None:
    logger.info("Picture %s moves from note %s to note %s, which still uses it", image.id, image.note_id, note_id)
    image.note_id = note_id


@sees_deleted_notes
def sync_note_images(db: Session, note: Note) -> None:
    """Bring the pictures of a note in line with its text.

    A pasted picture that left the text stays while a saved version of the note shows it, moves to another note that uses
    it, and is deleted otherwise. A picture in the text that belongs to no note (or only to the history of another
    note, or to a deleted note) is linked to this one; a picture another note shows stays with that note.
    """
    db.flush()
    shown = image_ids_in(note.content)
    dropped = {i.id: i for i in db.query(NoteImage).filter(NoteImage.note_id == note.id, is_pasted()) if i.id.lower() not in shown}
    if dropped:
        users = _find_users(db, set(dropped), prefer=note.id)
        for image_id, image in dropped.items():
            user = users.get(image_id)
            if user is None:
                logger.info("Deleting picture %s of note %s: no text and no version shows it", image_id, note.id)
                db.delete(image)
            elif user != note.id:
                _move(db, image, user)
    claim_free_images(db, note)


@sees_deleted_notes
def claim_free_images(db: Session, note: Note) -> None:
    """Link the pictures the text of a note shows to it, when no other note shows them: see ``sync_note_images``."""
    shown = image_ids_in(note.content)
    if shown:
        of_deleted = NoteImage.note_id.in_(select(Note.id).where(Note.deleted_at.is_not(None)))
        free = or_(NoteImage.note_id.is_(None), only_in_history(), of_deleted)
        for image in db.query(NoteImage).filter(NoteImage.id.in_(shown), is_picture(), free):
            if image.note_id != note.id:
                image.note_id = note.id


@sees_deleted_notes
def rehome_shared_images(db: Session, note_ids: Iterable[int], live_only: bool = False) -> int:
    """Before ``note_ids`` are deleted: give their pictures that other notes use to those notes. Returns how many.
    ``live_only``: they go to Recently deleted, other notes there do not count."""
    going = set(note_ids)
    if not going:
        return 0
    db.flush()
    images = {}
    ids = sorted(going)
    for start in range(0, len(ids), 500):
        chunk = ids[start:start + 500]
        images.update({i: owner for i, owner in db.query(NoteImage.id, NoteImage.note_id).filter(NoteImage.note_id.in_(chunk), is_picture())})
    users = _find_users(db, set(images), going, live_only=live_only) if images else {}
    for image_id, user in users.items():
        owner = db.get(Note, images[image_id])
        _move(db, db.get(NoteImage, image_id), user)
        if owner is not None:
            db.flush()
            db.expire(owner, ["images"])  # else the ORM cascade still deletes the picture with the old owner
    return len(users)


def only_in_history():
    """True for a pasted picture whose note does not show it any more while one of the note's versions does."""
    shown = exists().where(and_(Note.id == NoteImage.note_id, Note.content.contains(NoteImage.id))).correlate(NoteImage)
    in_version = exists().where(and_(NoteVersion.note_id == NoteImage.note_id, NoteVersion.content.contains(NoteImage.id))).correlate(NoteImage)
    return and_(is_pasted(), not_(shown), in_version)
