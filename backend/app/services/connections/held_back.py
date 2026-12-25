"""
What a deleted sensitive note leaves behind
===========================================

The title of an activity or achievement may repeat what its sensitive note says, so the connected tools never send it.
Deleting the note for good removes the link that showed this. Their keys are therefore kept in
``connection-held-back.json`` (ids and creation times, no text) when a sensitive note is deleted, also while every
connection is switched off. A note in *Recently deleted* still has its links and is found through them.
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Optional, Set

from sqlalchemy import event, or_, select
from sqlalchemy.orm import Session

from app.models.action_item import ActionItem, ActionItemNote
from app.models.goal import GoalAchievement, GoalAchievementSource
from app.models.note import Note
from app.services.connections.store import Store, StoreUnreadable

logger = logging.getLogger(__name__)
store = Store("held-back")
# Tables, not models: the rule that hides notes in Recently deleted works on models only.
_note, _item, _link = Note.__table__, ActionItem.__table__, ActionItemNote.__table__
_win, _source = GoalAchievement.__table__, GoalAchievementSource.__table__


def key(row_id: int, created_at: Optional[datetime]) -> str:
    """Id and creation time: an id that was used again is another row. Stored as UTC without a zone; read as local time
    the key would change with the clock of the computer."""
    return f"{row_id}-{int(created_at.replace(tzinfo=created_at.tzinfo or timezone.utc).timestamp()) if created_at else 0}"


def _activities_of(notes):
    return select(_item.c.id, _item.c.created_at).join(_link, _link.c.action_item_id == _item.c.id).where(_link.c.note_id.in_(notes))


def _achievements_of(notes):
    return select(_win.c.id, _win.c.created_at).where(or_(
        _win.c.note_id.in_(notes), _win.c.id.in_(select(_source.c.achievement_id).where(_source.c.note_id.in_(notes)))))


def _hidden(db: Session, table, linked, kept: str) -> Set[int]:
    keys = set(store.load().get(kept) or [])
    ids = {row.id for row in db.execute(linked(select(_note.c.id).where(_note.c.is_sensitive.is_(True))))}
    if keys:
        rows = db.execute(select(table.c.id, table.c.created_at).where(table.c.id.in_({int(k.split("-")[0]) for k in keys})))
        ids |= {row.id for row in rows if key(row.id, row.created_at) in keys}
    return ids


def activities(db: Session) -> Set[int]:
    """Ids of the activities that belong, or belonged, to a sensitive note."""
    return _hidden(db, _item, _activities_of, "activities")


def achievements(db: Session) -> Set[int]:
    return _hidden(db, _win, _achievements_of, "achievements")


@event.listens_for(Session, "before_flush")
def _remember(session: Session, *_: object) -> None:
    notes = [n.id for n in session.deleted if isinstance(n, Note) and n.is_sensitive]
    if not notes:
        return
    found = {kept: {key(r.id, r.created_at) for r in session.execute(linked(notes))}
             for kept, linked in (("activities", _activities_of), ("achievements", _achievements_of))}
    if not any(found.values()):
        return
    try:
        store.update(lambda d: d.update({kept: sorted(set(d.get(kept) or []) | keys) for kept, keys in found.items()}))
    except StoreUnreadable as exc:
        logger.error("%s Until then nothing is sent.", exc)  # reading it fails too, so the tools stop
