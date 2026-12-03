"""
Note lineage
============

Builds the data for the lineage graph and the activity timeline of one note in a few
queries, regardless of how many notes are connected:

    - walks the note links breadth first, one query per level (not one per note),
    - loads all reached notes (with their account name) in one query,
    - loads all edges between the reached notes in one query,
    - loads the activities linked to any reached note in one query.

Shared by ``GET /api/notes/{id}/lineage`` and the MCP tool ``bublex_get_note_lineage``.

Privacy: only titles and metadata are returned, never note content or activity
descriptions, so sensitive notes expose nothing beyond what the note links already show.

Link direction (as stored): ``source -> target``.
    - follows:    target follows from source (source is earlier)
    - blocks:     source is blocked by target
    - references: source references target
    - related, duplicate: no direction
The left-to-right ordering of the graph is decided by the frontend
(``frontend/src/utils/lineage.ts``).
"""
from typing import Any, Dict, List, Optional, Set

from sqlalchemy import and_, or_
from sqlalchemy.orm import Session, joinedload, selectinload

from app.models.action_item import ActionItem as ActionItemModel, ActionItemNote, ActionItemPerson
from app.models.note import Note as NoteModel
from app.models.note_link import NoteLink as NoteLinkModel

DEFAULT_DEPTH = 3
MAX_DEPTH = 6
MAX_NODES = 150


def _iso(value: Any) -> Optional[str]:
    if value is None:
        return None
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


def build_note_lineage(
    db: Session,
    note_id: int,
    depth: int = DEFAULT_DEPTH,
    include_archived_activities: bool = False,
) -> Dict[str, Any]:
    """Return ``{root_note_id, depth, truncated, nodes, edges, activities}`` for a note.

    Raises ``LookupError`` when the note does not exist.
    """
    root = db.query(NoteModel.id).filter(NoteModel.id == note_id).first()
    if root is None:
        raise LookupError("Note not found")
    depth = max(0, min(int(depth), MAX_DEPTH))

    reached: Set[int] = {note_id}
    frontier: Set[int] = {note_id}
    truncated = False
    for _ in range(depth):
        if not frontier or truncated:
            break
        rows = (
            db.query(NoteLinkModel.source_note_id, NoteLinkModel.target_note_id)
            .filter(or_(NoteLinkModel.source_note_id.in_(frontier), NoteLinkModel.target_note_id.in_(frontier)))
            .filter(NoteLinkModel.link_type != "stacked")  # stacks only group cards in the list; lineage stays as it was
            .all()
        )
        found: Set[int] = set()
        for source_id, target_id in rows:
            found.add(source_id)
            found.add(target_id)
        next_frontier = found - reached
        room = MAX_NODES - len(reached)
        if len(next_frontier) > room:
            truncated = True
            next_frontier = set(sorted(next_frontier)[: max(room, 0)])
        reached |= next_frontier
        frontier = next_frontier

    notes = (
        db.query(NoteModel)
        .options(joinedload(NoteModel.account))
        .filter(NoteModel.id.in_(reached))
        .all()
    )
    notes.sort(key=lambda n: (n.created_at is None, n.created_at, n.id))
    nodes = [
        {
            "id": n.id,
            "title": n.title,
            "account_id": n.account_id,
            "account_name": n.account.name if n.account else None,
            "meeting_type": n.meeting_type,
            "is_sensitive": bool(n.is_sensitive),
            "is_archived": bool(n.is_archived),
            "created_at": _iso(n.created_at),
        }
        for n in notes
    ]

    links = (
        db.query(NoteLinkModel)
        .filter(and_(NoteLinkModel.source_note_id.in_(reached), NoteLinkModel.target_note_id.in_(reached)))
        .filter(NoteLinkModel.link_type != "stacked")
        .order_by(NoteLinkModel.id)
        .all()
    )
    edges = [
        {"id": l.id, "source": l.source_note_id, "target": l.target_note_id, "link_type": l.link_type}
        for l in links
    ]

    query = (
        db.query(ActionItemModel)
        .join(ActionItemNote, ActionItemNote.action_item_id == ActionItemModel.id)
        .filter(ActionItemNote.note_id.in_(reached))
        .options(
            selectinload(ActionItemModel.note_assignments),
            selectinload(ActionItemModel.person_assignments).joinedload(ActionItemPerson.person),
            selectinload(ActionItemModel.assigned_customers),
        )
        .distinct()
    )
    if not include_archived_activities:
        query = query.filter(ActionItemModel.is_archived.is_(False))
    items = query.all()
    items.sort(key=lambda a: (a.due_date is None, a.due_date, a.id))
    activities: List[Dict[str, Any]] = []
    for item in items:
        status = item.status.value if hasattr(item.status, "value") else str(item.status)
        owners = [pa.person.name for pa in item.person_assignments if pa.person]
        owners += [c.name for c in item.assigned_customers]
        activities.append(
            {
                "id": item.id,
                "title": item.title,
                "status": status,
                "due_date": _iso(item.due_date),
                "completed_at": _iso(item.completed_at),
                "is_archived": bool(item.is_archived),
                "account_id": item.account_id,
                "note_ids": sorted(a.note_id for a in item.note_assignments if a.note_id in reached),
                "owners": owners,
            }
        )

    return {
        "root_note_id": note_id,
        "depth": depth,
        "truncated": truncated,
        "nodes": nodes,
        "edges": edges,
        "activities": activities,
    }
