"""Merge duplicate people, customer contacts and accounts (G7). No schema change.

Used by ``POST /api/merge/{kind}``, ``GET /api/merge/candidates`` and the MCP tools
``bublex_merge_records`` / ``bublex_find_merge_candidates``.

What happens (``source`` rows are merged into one ``target``):
- people:    team assignments (person_accounts), note assignments, activity owners move to the target;
             empty contact fields and the role of the target are filled from the source.
- customers: account assignments, note links, activity links and LinkedIn contacts move; empty fields are filled.
- accounts:  notes, activities, recurring activities, opportunities (with their note/activity links),
             LinkedIn contacts and outreaches, team, customer contacts, clusters and imports move; empty
             account fields are filled. Moved notes are queued for re-indexing (their embedding text holds
             the account name). Personal and non-personal accounts are never mixed.
- Links the target already has are not duplicated.
- ``originals``: ``archive`` (default: the source is archived, so Settings -> Archive can restore it; the moved
  links stay on the target), ``delete`` (permanent) or ``keep``.
- ``dry_run`` returns the same counts without writing anything.

Candidates (:func:`find_candidates`) reuse the matching rules of ``duplicate_detection`` (normalised names, e-mail).
"""
from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional, Sequence

from sqlalchemy import delete, insert, select, update
from sqlalchemy.orm import Session

from app.models.account import Account, person_accounts
from app.models.action_item import ActionItem, ActionItemPerson
from app.models.cluster import account_clusters
from app.models.customer import Customer, action_item_customers, customer_accounts, note_customers
from app.models.linkedin import LinkedInContact, LinkedInOutreach
from app.database import sees_deleted_notes
from app.models.note import Note, NoteAssignment
from app.models.opportunity import Opportunity
from app.models.person import Person
from app.models.recurring_action_item import RecurringActionItem
from app.services.archive_filter import now_utc
from app.services.duplicate_detection import normalize_name

logger = logging.getLogger(__name__)

KINDS = ("person", "customer", "account")
ORIGINALS = ("archive", "delete", "keep")
MAX_SOURCES = 20
_MODELS = {"person": Person, "customer": Customer, "account": Account}
_FILL = {
    "person": ("role_id", "role_type", "title", "email", "phone", "address"),
    "customer": ("title", "email", "phone", "address"),
    "account": ("regional_zuordnung", "location_city", "location_address", "icon_name", "color", "icon_color"),
}


class MergeError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


def _validate(db: Session, kind: str, target_id: int, source_ids: Sequence[int], originals: str):
    if kind not in KINDS:
        raise MergeError(422, f"kind must be one of {list(KINDS)}")
    if originals not in ORIGINALS:
        raise MergeError(422, f"originals must be one of {list(ORIGINALS)}")
    sources = list(dict.fromkeys(int(i) for i in source_ids))
    if not sources or len(sources) > MAX_SOURCES:
        raise MergeError(422, f"Choose between 1 and {MAX_SOURCES} records to merge into the target")
    if int(target_id) in sources:
        raise MergeError(422, "The target cannot also be a source")
    model = _MODELS[kind]
    target = db.query(model).filter(model.id == int(target_id)).first()
    if target is None:
        raise MergeError(404, f"{kind} {target_id} not found")
    if target.archived_at is not None:
        raise MergeError(422, "The target is archived; restore it first or choose another target")
    rows = db.query(model).filter(model.id.in_(sources)).all()
    missing = sorted(set(sources) - {r.id for r in rows})
    if missing:
        raise MergeError(404, f"{kind} not found: {missing}")
    if kind == "account":
        from app.services.default_account import default_account_id

        if default_account_id(db) in sources:
            raise MergeError(422, "The default activity account cannot be merged into another account")
        if any(bool(r.is_personal) != bool(target.is_personal) for r in rows):
            raise MergeError(422, "A personal account cannot be merged with a normal account")
    order = {i: n for n, i in enumerate(sources)}
    return target, sorted(rows, key=lambda r: order[r.id])


def _ids(db: Session, stmt) -> set:
    return {r[0] for r in db.execute(stmt).all()}


def _move_pairs(db: Session, table, fixed_col: str, other_col: str, source_id: int, target_id: int, dry: bool) -> int:
    """Re-point rows of a join table from source to target; rows the target already has are dropped. Returns moved count."""
    t = table.c
    have = _ids(db, select(t[other_col]).where(t[fixed_col] == target_id))
    mine = _ids(db, select(t[other_col]).where(t[fixed_col] == source_id))
    new = mine - have
    if not dry:
        db.execute(delete(table).where(t[fixed_col] == source_id))
        for value in new:
            db.execute(insert(table).values({fixed_col: target_id, other_col: value}))
    return len(new)


def _fill(kind: str, target, source) -> List[str]:
    filled = []
    for col in _FILL[kind]:
        if getattr(target, col, None) in (None, "") and getattr(source, col, None) not in (None, ""):
            setattr(target, col, getattr(source, col))
            filled.append(col)
    return filled


def _bump(total: Dict[str, int], part: Dict[str, int]) -> None:
    for k, v in part.items():
        total[k] = total.get(k, 0) + v


def _merge_person(db, target: Person, source: Person, dry: bool) -> Dict[str, int]:
    moved = {
        "accounts": _move_pairs(db, person_accounts, "person_id", "account_id", source.id, target.id, dry),
        "notes": _move_pairs(db, NoteAssignment.__table__, "person_id", "note_id", source.id, target.id, dry),
        "activities": _move_pairs(db, ActionItemPerson.__table__, "person_id", "action_item_id", source.id, target.id, dry),
    }
    if not dry:
        moved["fields_filled"] = len(_fill("person", target, source))
    return moved


def _merge_customer(db, target: Customer, source: Customer, dry: bool) -> Dict[str, int]:
    moved = {
        "accounts": _move_pairs(db, customer_accounts, "customer_id", "account_id", source.id, target.id, dry),
        "notes": _move_pairs(db, note_customers, "customer_id", "note_id", source.id, target.id, dry),
        "activities": _move_pairs(db, action_item_customers, "customer_id", "action_item_id", source.id, target.id, dry),
    }
    linked = db.query(LinkedInContact).filter(LinkedInContact.customer_id == source.id)
    moved["linkedin_contacts"] = linked.count()
    if not dry:
        linked.update({LinkedInContact.customer_id: target.id}, synchronize_session=False)
        moved["fields_filled"] = len(_fill("customer", target, source))
    return moved


@sees_deleted_notes  # they move along, or deleting the source account would take them
def _merge_account(db, target: Account, source: Account, dry: bool, notes_to_index: List[int]) -> Dict[str, int]:
    moved = {
        "notes": db.query(Note).filter(Note.account_id == source.id).count(),
        "activities": db.query(ActionItem).filter(ActionItem.account_id == source.id).count(),
        "recurring_activities": db.query(RecurringActionItem).filter(RecurringActionItem.account_id == source.id).count(),
        "opportunities": db.query(Opportunity).filter(Opportunity.account_id == source.id).count(),
        "linkedin_contacts": db.query(LinkedInContact).filter(LinkedInContact.account_id == source.id).count(),
        "linkedin_outreaches": db.query(LinkedInOutreach).filter(LinkedInOutreach.account_id == source.id).count(),
        "team": _move_pairs(db, person_accounts, "account_id", "person_id", source.id, target.id, dry),
        "customers": _move_pairs(db, customer_accounts, "account_id", "customer_id", source.id, target.id, dry),
        "clusters": _move_pairs(db, account_clusters, "account_id", "cluster_id", source.id, target.id, dry),
    }
    if dry:
        return moved
    notes_to_index.extend(r[0] for r in db.query(Note.id).filter(Note.account_id == source.id).all())
    offset = (db.query(Note.position).filter(Note.account_id == target.id).order_by(Note.position.desc()).limit(1).scalar() or 0) + 1
    for n, note in enumerate(db.query(Note).filter(Note.account_id == source.id).order_by(Note.position, Note.id).all()):
        note.account_id = target.id
        note.position = offset + n
    for model in (ActionItem, RecurringActionItem, Opportunity, LinkedInContact, LinkedInOutreach):
        db.query(model).filter(model.account_id == source.id).update({model.account_id: target.id}, synchronize_session=False)
    from app.models.account_import import AccountImport
    from app.models.email_capture import EmailCaptureSettings

    db.query(AccountImport).filter(AccountImport.account_id == source.id).update({AccountImport.account_id: target.id}, synchronize_session=False)
    db.query(EmailCaptureSettings).filter(EmailCaptureSettings.default_account_id == source.id).update(
        {EmailCaptureSettings.default_account_id: target.id}, synchronize_session=False)
    have_links = set(target.salesforce_opportunities_links)
    extra = [x for x in source.salesforce_opportunities_links if x not in have_links]
    if extra:
        target.salesforce_opportunities_links = list(target.salesforce_opportunities_links) + extra
    moved["fields_filled"] = len(_fill("account", target, source))
    return moved


def merge_records(db: Session, kind: str, target_id: int, source_ids: Sequence[int], originals: str = "archive",
                  dry_run: bool = False) -> Dict[str, Any]:
    """Merge ``source_ids`` into ``target_id``. Returns ``{kind, target, sources, originals, moved, dry_run}``."""
    target, sources = _validate(db, kind, target_id, source_ids, originals)
    moved: Dict[str, int] = {}
    notes_to_index: List[int] = []
    try:
        for source in sources:
            if kind == "person":
                part = _merge_person(db, target, source, dry_run)
            elif kind == "customer":
                part = _merge_customer(db, target, source, dry_run)
            else:
                part = _merge_account(db, target, source, dry_run, notes_to_index)
            _bump(moved, part)
        if dry_run:
            db.rollback()
        else:
            if kind in ("person", "customer"):
                # notes that mention the person/customer carry its name in their embedding text
                moved_note_ids = {r[0] for r in db.execute(
                    select((NoteAssignment.__table__ if kind == "person" else note_customers).c.note_id).where(
                        (NoteAssignment.__table__.c.person_id if kind == "person" else note_customers.c.customer_id) == target.id)).all()}
                notes_to_index.extend(moved_note_ids)
            for source in sources:
                if originals == "archive":
                    if source.archived_at is None:
                        source.archived_at = now_utc()
                elif originals == "delete":
                    db.flush()
                    db.expire(source)
                    db.delete(source)
            db.commit()
    except MergeError:
        db.rollback()
        raise
    except Exception:
        db.rollback()
        raise
    if not dry_run and notes_to_index:
        from app.services.embedding_queue import schedule_note_embedding

        for nid in dict.fromkeys(notes_to_index):
            schedule_note_embedding(nid, db)
    logger.info("Merged %s %s into %s (originals: %s, dry_run: %s)", kind, [s.id for s in sources], target_id, originals, dry_run)
    return {
        "kind": kind,
        "target": {"id": target.id, "name": target.name},
        "sources": [{"id": s.id, "name": s.name} for s in sources],
        "originals": originals,
        "moved": moved,
        "dry_run": dry_run,
        "reversible": originals == "archive" and "The sources are archived and can be restored (Settings, Archive); links already moved stay on the target."
        or None,
    }


def find_candidates(db: Session, kind: str, include_private: bool = False) -> List[Dict[str, Any]]:
    """Groups of active records that look like the same thing: ``[{reason, records: [{id, name, ...}]}]``."""
    if kind not in KINDS:
        raise MergeError(422, f"kind must be one of {list(KINDS)}")
    model = _MODELS[kind]
    query = db.query(model).filter(model.archived_at.is_(None))
    if kind == "account" and not include_private:
        query = query.filter(Account.is_personal.is_(False))
    rows = query.order_by(model.name, model.id).all()
    groups: Dict[str, Dict[str, Any]] = {}
    seen_in_group: set = set()

    def add(key: str, reason: str, row) -> None:
        group = groups.setdefault(key, {"reason": reason, "records": []})
        if row.id not in {r["id"] for r in group["records"]}:
            rec = {"id": row.id, "name": row.name}
            if kind != "account":
                rec["email"] = row.email
                rec["title"] = row.title
            group["records"].append(rec)

    for row in rows:
        key = normalize_name(row.name)
        if key:
            add(f"name:{key}", "same name", row)
        email = (getattr(row, "email", None) or "").strip().lower()
        if email and kind != "account":
            add(f"email:{email}", "same email", row)
    out = [g for g in groups.values() if len(g["records"]) > 1]
    # a pair found by name and by e-mail is one finding
    for g in out:
        seen_in_group.add(tuple(sorted(r["id"] for r in g["records"])))
    unique, keys = [], set()
    for g in out:
        k = tuple(sorted(r["id"] for r in g["records"]))
        if k not in keys:
            keys.add(k)
            unique.append(g)
    return unique
