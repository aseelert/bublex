"""
Pinned notes
============

A pinned note is a ``note`` row in ``user_favorites`` (the same table as ``/api/favorites``). ``Note.is_pinned`` reads
it, and deleting a note removes it (app/models/note.py). Pinning is not an edit: ``updated_at`` stays as it is.
"""
from sqlalchemy.orm import Session

from app.models.note import Note
from app.models.user_activity import ItemType, UserFavorite


def set_pinned(db: Session, note: Note, pinned: bool) -> None:
    """Pin or unpin a note (no commit). Asking for the state it already has changes nothing."""
    if bool(note.is_pinned) == pinned:
        return
    if pinned:
        db.add(UserFavorite(item_type=ItemType.NOTE.value, item_id=note.id))
    else:
        db.query(UserFavorite).filter(
            UserFavorite.item_type == ItemType.NOTE.value, UserFavorite.item_id == note.id
        ).delete(synchronize_session=False)
    db.flush()
    db.expire(note, ["is_pinned"])
