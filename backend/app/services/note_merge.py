"""Merge several notes of one account into a single note.

Used by ``POST /api/notes/merge`` and the MCP tool ``bublex_merge_notes``. No schema change.

Content: the main (target) note keeps its own text on top, every other note follows as its own
section ``## <title> (DD.MM.YYYY)`` (meeting date, else created date), newest first, with its
own headings moved below the section heading (``#``/``##`` become ``###``).
Everything attached to the originals moves to the main note: tags, people, customer contacts,
files, note links (self links and duplicates dropped), activities and opportunities.
The main note's previous text is kept as a version ("Before merge"). Originals are archived
(default, recoverable), deleted or kept.
"""
from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models.action_item import ActionItemNote
from app.models.customer import note_customers
from app.models.note import Note as NoteModel, NoteAssignment, NoteTag
from app.models.note_image import NoteImage
from app.models.note_link import NoteLink
from app.models.opportunity import OpportunityNote

logger = logging.getLogger(__name__)

MIN_NOTES = 2
MAX_NOTES = 20
ORIGINALS = ("archive", "delete", "keep")
_HEADING = re.compile(r"^( {0,3})(#{1,6})([ \t]+\S.*)$")
_FENCE = re.compile(r"^\s*(```|~~~)")


class MergeError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def note_date(note: NoteModel) -> Optional[date]:
    created = note.created_at.date() if isinstance(note.created_at, datetime) else note.created_at
    return note.due_date or created


def format_date(value: Optional[date]) -> str:
    return value.strftime("%d.%m.%Y") if value else ""


def default_target(notes: List[NoteModel]) -> NoteModel:
    """The newest note by meeting date, else created date (highest id wins a tie)."""
    return max(notes, key=lambda n: (note_date(n) or date.min, n.id))


def demote_headings(content: str) -> str:
    """Move headings of an embedded note below its section heading: # and ## become ###."""
    out: List[str] = []
    fenced = False
    for line in (content or "").splitlines():
        if _FENCE.match(line):
            fenced = not fenced
        match = None if fenced else _HEADING.match(line)
        if match and len(match.group(2)) <= 2:
            line = f"{match.group(1)}###{match.group(3)}"
        out.append(line)
    return "\n".join(out)


def build_content(target: NoteModel, others: List[NoteModel]) -> str:
    parts = [(target.content or "").strip()]
    for note in sorted(others, key=lambda n: (note_date(n) or date.min, n.id), reverse=True):
        d = format_date(note_date(note))
        heading = f"## {note.title.strip()}" + (f" ({d})" if d else "")
        body = demote_headings((note.content or "").strip())
        parts.append(f"{heading}\n\n{body}".rstrip())
    text_ = "\n\n".join(p for p in parts if p)
    try:
        from app.services.content_guidelines import normalize_markdown

        fixed = normalize_markdown(text_).text
        return fixed if isinstance(fixed, str) and fixed.strip() else text_
    except Exception:  # noqa: BLE001 - formatting is a nicety, never block a merge
        return text_


@dataclass
class _Plan:
    ids: List[int]
    target: NoteModel
    others: List[NoteModel]
    content: str
    title: str
    moved: Dict[str, int] = field(default_factory=dict)
    sensitive: bool = False
    link_keep: List[Tuple[NoteLink, int, int]] = field(default_factory=list)  # (row, new source, new target)


def _plan(db: Session, note_ids: List[int], target_id: Optional[int], title: Optional[str]) -> _Plan:
    ids = list(dict.fromkeys(int(i) for i in note_ids))
    if not MIN_NOTES <= len(ids) <= MAX_NOTES:
        raise MergeError(422, f"Select between {MIN_NOTES} and {MAX_NOTES} different notes to merge")
    notes = db.query(NoteModel).filter(NoteModel.id.in_(ids)).all()
    missing = sorted(set(ids) - {n.id for n in notes})
    if missing:
        raise MergeError(404, f"Note not found: {missing}")
    if len({n.account_id for n in notes}) != 1:
        raise MergeError(422, "Notes of different accounts cannot be merged")
    if target_id is None:
        target = default_target(notes)
    else:
        target = next((n for n in notes if n.id == target_id), None)
        if target is None:
            raise MergeError(422, "target_id must be one of note_ids")
    others = [n for n in notes if n.id != target.id]
    other_ids = [n.id for n in others]
    plan = _Plan(ids=ids, target=target, others=others, content=build_content(target, others),
                 title=(title or "").strip() or target.title)
    plan.sensitive = any(n.is_sensitive for n in notes)

    def pairs(model, col_note, col_other):
        return {(r[0], r[1]) for r in db.query(col_other, col_note).filter(col_note.in_(ids)).all()}

    # people, customers, tags: what the target does not have yet
    have_p = {r[0] for r in db.query(NoteAssignment.person_id).filter(NoteAssignment.note_id == target.id)}
    new_p = {r[0] for r in db.query(NoteAssignment.person_id).filter(NoteAssignment.note_id.in_(other_ids))} - have_p
    have_c = {r[0] for r in db.query(note_customers.c.customer_id).filter(note_customers.c.note_id == target.id)}
    new_c = {r[0] for r in db.query(note_customers.c.customer_id).filter(note_customers.c.note_id.in_(other_ids))} - have_c
    have_t = {r[0] for r in db.query(NoteTag.tag_name).filter(NoteTag.note_id == target.id)}
    new_t = {r[0] for r in db.query(NoteTag.tag_name).filter(NoteTag.note_id.in_(other_ids))} - have_t
    have_a = {r[0] for r in db.query(ActionItemNote.action_item_id).filter(ActionItemNote.note_id == target.id)}
    new_a = {r[0] for r in db.query(ActionItemNote.action_item_id).filter(ActionItemNote.note_id.in_(other_ids))} - have_a
    have_o = {r[0] for r in db.query(OpportunityNote.opportunity_id).filter(OpportunityNote.note_id == target.id)}
    new_o = {r[0] for r in db.query(OpportunityNote.opportunity_id).filter(OpportunityNote.note_id.in_(other_ids))} - have_o
    files = db.query(NoteImage).filter(NoteImage.note_id.in_(other_ids)).count()

    # links: re-point to the target, drop self links and duplicates
    merged = set(ids)
    seen = {(l.source_note_id, l.target_note_id, l.link_type)
            for l in db.query(NoteLink).filter(NoteLink.source_note_id == target.id, NoteLink.target_note_id.notin_(merged))}
    seen |= {(l.source_note_id, l.target_note_id, l.link_type)
             for l in db.query(NoteLink).filter(NoteLink.target_note_id == target.id, NoteLink.source_note_id.notin_(merged))}
    rows = db.query(NoteLink).filter(NoteLink.source_note_id.in_(other_ids) | NoteLink.target_note_id.in_(other_ids)).order_by(NoteLink.id).all()
    for row in rows:
        s = target.id if row.source_note_id in merged else row.source_note_id
        t = target.id if row.target_note_id in merged else row.target_note_id
        key = (s, t, row.link_type)
        if s == t or key in seen:
            continue
        seen.add(key)
        plan.link_keep.append((row, s, t))

    plan.moved = {
        "files": files, "activities": len(new_a), "opportunities": len(new_o), "links": len(plan.link_keep),
        "people": len(new_p), "customers": len(new_c), "tags": len(new_t),
    }
    plan._new = (new_p, new_c, new_t)  # type: ignore[attr-defined]
    return plan


def merge_notes(db: Session, note_ids: List[int], target_id: Optional[int] = None, title: Optional[str] = None,
                originals: str = "archive", dry_run: bool = False) -> Dict[str, Any]:
    """Merge the notes. Returns ``{merged_ids, target_id, title, content, originals, moved, is_sensitive, dry_run}``."""
    if originals not in ORIGINALS:
        raise MergeError(422, f"originals must be one of {list(ORIGINALS)}")
    plan = _plan(db, note_ids, target_id, title)
    other_ids = [n.id for n in plan.others]
    if originals == "delete":
        from app.services.audit_note import is_audit_note

        if any(is_audit_note(db, i) for i in other_ids):
            raise MergeError(422, "The audit note of an account import cannot be deleted; archive it instead")
    result = {
        "target_id": plan.target.id, "merged_ids": plan.ids, "title": plan.title, "content": plan.content,
        "originals": originals, "moved": plan.moved, "is_sensitive": plan.sensitive or bool(plan.target.is_sensitive),
        "dry_run": dry_run,
    }
    if dry_run:
        return result

    from app.api.note_versions import create_note_version

    target = plan.target
    new_p, new_c, new_t = plan._new  # type: ignore[attr-defined]
    create_note_version(target, db, change_summary="Before merge", created_by="user")

    target.title = plan.title
    target.content = plan.content
    if plan.sensitive:
        target.is_sensitive = True
    for pid in new_p:
        db.add(NoteAssignment(note_id=target.id, person_id=pid))
    for tag in new_t:
        db.add(NoteTag(note_id=target.id, tag_name=tag))
    for cid in new_c:
        db.execute(note_customers.insert().values(note_id=target.id, customer_id=cid))
    db.flush()

    # activities and opportunities: re-link (skip pairs the target already has)
    for model, col in ((ActionItemNote, "action_item_id"), (OpportunityNote, "opportunity_id")):
        have = {getattr(r, col) for r in db.query(model).filter(model.note_id == target.id)}
        for row in db.query(model).filter(model.note_id.in_(other_ids)).all():
            value = getattr(row, col)
            if value not in have:
                have.add(value)
                db.add(model(**{col: value, "note_id": target.id}))
        db.query(model).filter(model.note_id.in_(other_ids)).delete(synchronize_session=False)

    db.query(NoteImage).filter(NoteImage.note_id.in_(other_ids)).update({NoteImage.note_id: target.id}, synchronize_session=False)

    keep_ids = set()
    for row, s, t in plan.link_keep:
        row.source_note_id, row.target_note_id = s, t
        keep_ids.add(row.id)
    drop = db.query(NoteLink).filter(NoteLink.source_note_id.in_(other_ids) | NoteLink.target_note_id.in_(other_ids))
    for row in drop.all():
        if row.id not in keep_ids:
            db.delete(row)
    db.flush()

    # notes that pointed at an original as their parent now point at the merged note
    db.query(NoteModel).filter(NoteModel.parent_note_id.in_(other_ids), NoteModel.id.notin_(plan.ids)).update(
        {NoteModel.parent_note_id: target.id}, synchronize_session=False)
    if target.parent_note_id in other_ids:
        target.parent_note_id = None

    if originals == "archive":
        db.execute(text(f"UPDATE notes SET is_archived = 1 WHERE id IN ({','.join(str(int(i)) for i in other_ids)})"))
    db.commit()
    db.expire_all()

    if originals == "delete":
        from app.services import note_bin

        for nid in other_ids:
            try:
                note_bin.delete_note(db, nid, permanent=True)  # its content moved to the merged note: nothing to restore
            except (note_bin.NoteNotFound, note_bin.NoteProtected) as exc:  # e.g. audit note: leave it archived instead
                logger.warning("Merge: could not delete note %s: %s", nid, exc)
                db.execute(text("UPDATE notes SET is_archived = 1 WHERE id = :i"), {"i": nid})
                db.commit()

    from app.services.embedding_queue import schedule_note_embedding

    schedule_note_embedding(target.id, db)
    logger.info("Merged notes %s into %s (originals: %s)", other_ids, target.id, originals)
    return result
