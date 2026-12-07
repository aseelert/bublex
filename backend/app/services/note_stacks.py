"""Note stacks: put one note under another in the notes list, like papers on a pile.

A stack is stored as an ordinary note link with ``link_type = "stacked"`` (no extra table, no database
change): ``source`` is the note on top, ``target`` the note stacked under it. A note sits under at most one
note, so stacking a note again moves it, and a note can never end up under itself (no cycles).
Stacking keeps both notes, their text and their version history (lineage) exactly as they are; it only
groups them in the list. Unstacking deletes the one link.

Used by:
    - app/api/note_links.py: POST/DELETE /api/notes/{note_id}/stack
    - app/api/mcp_manage.py: bublex_stack_note, bublex_unstack_note
"""
from typing import Any, Dict, Optional, Set

from sqlalchemy.orm import Session

from app.models.note import Note as NoteModel
from app.models.note_link import NoteLink as NoteLinkModel, NoteLinkType

STACKED = NoteLinkType.STACKED.value


class StackError(ValueError):
    """A stack request that cannot be done (unknown note, other account, would loop)."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def parent_link(db: Session, note_id: int) -> Optional[NoteLinkModel]:
    """The link that puts ``note_id`` under another note, if any."""
    return (
        db.query(NoteLinkModel)
        .filter(NoteLinkModel.target_note_id == note_id, NoteLinkModel.link_type == STACKED)
        .order_by(NoteLinkModel.id.desc())
        .first()
    )


def _ancestors(db: Session, note_id: int) -> Set[int]:
    """All notes above ``note_id`` in its stack (its parent, the parent's parent ...)."""
    seen: Set[int] = set()
    current = note_id
    while True:
        link = parent_link(db, current)
        if link is None or link.source_note_id in seen:
            return seen
        seen.add(link.source_note_id)
        current = link.source_note_id


def _note(db: Session, note_id: int) -> NoteModel:
    note = db.query(NoteModel).filter(NoteModel.id == note_id).first()
    if note is None:
        raise StackError(f"Note {note_id} not found", status=404)
    return note


def stack_note(db: Session, note_id: int, under_note_id: int) -> Dict[str, Any]:
    """Put ``note_id`` directly under ``under_note_id``. Returns the new and the previous place."""
    if note_id == under_note_id:
        raise StackError("A note cannot be stacked under itself")
    note = _note(db, note_id)
    under = _note(db, under_note_id)
    if note.account_id != under.account_id:
        raise StackError("Only notes of the same account can be stacked")
    if note_id in _ancestors(db, under_note_id):
        raise StackError(f"'{under.title}' is already stacked under '{note.title}'; that would make a loop")
    previous = parent_link(db, note_id)
    previous_under = previous.source_note_id if previous else None
    if previous_under == under_note_id:
        return {"note_id": note_id, "account_id": note.account_id, "under_note_id": under_note_id, "previous_under_note_id": previous_under,
                "link_id": previous.id, "changed": False}
    # a note sits under one note only: stacking it again moves it (the old link goes)
    for link in db.query(NoteLinkModel).filter(NoteLinkModel.target_note_id == note_id, NoteLinkModel.link_type == STACKED).all():
        db.delete(link)
    db.flush()
    link = NoteLinkModel(source_note_id=under_note_id, target_note_id=note_id, link_type=STACKED)
    db.add(link)
    db.commit()
    db.refresh(link)
    return {"note_id": note_id, "account_id": note.account_id, "under_note_id": under_note_id, "previous_under_note_id": previous_under,
            "link_id": link.id, "changed": True}


def unstack_note(db: Session, note_id: int) -> Dict[str, Any]:
    """Take ``note_id`` out of its stack (the notes stacked under it stay under it)."""
    note = _note(db, note_id)
    links = db.query(NoteLinkModel).filter(NoteLinkModel.target_note_id == note_id, NoteLinkModel.link_type == STACKED).all()
    previous_under = links[0].source_note_id if links else None
    for link in links:
        db.delete(link)
    db.commit()
    return {"note_id": note_id, "account_id": note.account_id, "previous_under_note_id": previous_under, "changed": bool(links)}
