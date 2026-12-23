"""
Deleted notes are invisible
===========================

A note in *Recently deleted* (``notes.deleted_at`` is set, see app/services/note_bin.py) stays in the database, but no
list, search, count, report, AI context or export may show it. One rule here does that for every ORM query, so no
screen has to remember it: notes with ``deleted_at`` and the rows that hang on them (tags, people, files, versions,
links, activities, opportunities, pins) are left out of each SELECT. Bulk UPDATE and DELETE
statements still reach them, so renaming a tag or deleting a person also covers notes that may come back. A bulk DELETE
that replaces a list the user edited adds ``shown(model)``.

``with including_deleted_notes(db):`` (or the decorator ``sees_deleted_notes``) switches the rule off for a session: the
bin itself, and everything that must reach all notes of an account (delete, content purge, merge).
``AppSession.delete`` (app/database.py) does it for the ORM cascade. Raw SQL and ``Model.__table__`` queries are not
covered: they add ``deleted_at IS NULL`` themselves where it matters.
"""
from sqlalchemy import and_, event, or_, select
from sqlalchemy.orm import Session, with_loader_criteria

from app.database import INCLUDE_DELETED
from app.models.action_item import ActionItemNote
from app.models.email_capture import EmailCapture
from app.models.note import Note, NoteAssignment, NoteTag
from app.models.note_image import NoteImage
from app.models.note_link import NoteLink
from app.models.note_version import NoteVersion
from app.models.opportunity import OpportunityNote
from app.models.user_activity import ItemType, RecentItem, UserFavorite

_notes = Note.__table__
_deleted_ids = select(_notes.c.id).where(_notes.c.deleted_at.is_not(None))


def _live(column):
    return column.not_in(_deleted_ids)


def _criteria(model, clause):
    # Stays with every object a query returns (joined loads need that), so AppSession.delete takes it off again
    return with_loader_criteria(model, clause, include_aliases=True)


def shown(model):
    """Clause for a bulk DELETE that replaces the links a person sees: links to deleted notes stay for a restore."""
    return _live(model.note_id)


_HIDE_DELETED = [
    _criteria(Note, Note.deleted_at.is_(None)),
    *(_criteria(model, _live(model.note_id)) for model in (NoteTag, NoteAssignment, NoteVersion, ActionItemNote, OpportunityNote)),
    *(_criteria(model, or_(model.note_id.is_(None), _live(model.note_id))) for model in (NoteImage, EmailCapture)),
    _criteria(NoteLink, and_(_live(NoteLink.source_note_id), _live(NoteLink.target_note_id))),
    *(_criteria(model, or_(model.item_type != ItemType.NOTE.value, _live(model.item_id))) for model in (UserFavorite, RecentItem)),
]


@event.listens_for(Session, "do_orm_execute")
def _hide_deleted_notes(state) -> None:
    if not state.is_select or state.is_column_load or state.session.info.get(INCLUDE_DELETED):
        return
    state.statement = state.statement.options(*_HIDE_DELETED)
