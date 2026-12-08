"""Bulk actions on notes, activities and accounts (REST ``POST .../bulk`` and the MCP tools).

One call changes up to ``MAX_IDS`` (200) rows with one action and answers one result per id
(``ok`` or ``failed`` with a reason), so the UI selection bar and an assistant can work on many rows
without 200 single calls. All changes of a call are committed in ONE transaction; ids that fail
validation (unknown, protected, bad value) are reported and skipped, they never abort the others.
``dry_run`` validates and reports without writing anything.

Notes:       archive, unarchive, add_tag, remove_tag, assign_person, unassign_person, move
Activities:  archive, unarchive, set_status, set_due_date, assign_person, unassign_person, move
Accounts:    archive, restore (same as ``bublex_archive`` / ``bublex_restore``)

Rules kept from the single edits: notes that carry the import audit tag keep it (``remove_tag`` of it
fails), archiving does not touch ``updated_at``, a status change keeps ``completed_at`` in step, a
changed note is re-queued for indexing exactly like ``PUT /api/notes/{id}``. Results never contain note
text or titles, so sensitive notes expose nothing here. No database change.
"""
from __future__ import annotations

import logging
import threading
from collections import OrderedDict
from datetime import date, datetime
from typing import Any, Dict, Iterable, List, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.models.account import Account as AccountModel
from app.models.action_item import ActionItem as ActionItemModel, ActionItemPerson, ActionItemStatus
from app.models.note import Note as NoteModel, NoteAssignment, NoteTag
from app.models.person import Person as PersonModel
from app.schemas.action_item import check_due_times
from app.services.action_item_archive import set_archived as set_activity_archived
from app.services.action_item_status import set_status
from app.services.audit_note import AUDIT_TAGS

logger = logging.getLogger(__name__)

MAX_IDS = 200
NOTE_ACTIONS = ("archive", "unarchive", "add_tag", "remove_tag", "assign_person", "unassign_person", "move")
ACTIVITY_ACTIONS = ("archive", "unarchive", "set_status", "set_due_date", "assign_person", "unassign_person", "move")
ACCOUNT_ACTIONS = ("archive", "restore")


_IDEMPOTENT: "OrderedDict[str, Dict[str, Any]]" = OrderedDict()
_IDEMPOTENT_MAX = 200
_idem_lock = threading.Lock()


def idempotent(key: Optional[str], scope: str, run):
    """Run ``run()`` once per (Idempotency-Key, scope); a repeat returns the stored answer without writing again.

    The store is in memory and bounded (the last 200 keys), enough to make a retried request safe. No key = no caching.
    """
    if not key:
        return run()
    full = f"{scope}:{key}"
    with _idem_lock:
        if full in _IDEMPOTENT:
            return {**_IDEMPOTENT[full], "replayed": True}
    result = run()
    with _idem_lock:
        _IDEMPOTENT[full] = result
        while len(_IDEMPOTENT) > _IDEMPOTENT_MAX:
            _IDEMPOTENT.popitem(last=False)
    return result


class BulkError(ValueError):
    """The whole request is invalid (unknown action, too many ids, missing parameter)."""


def _ids(ids: Iterable[Any]) -> List[int]:
    try:
        out = list(dict.fromkeys(int(i) for i in ids))
    except (TypeError, ValueError):
        raise BulkError("ids must be a list of integers")
    if not out:
        raise BulkError("ids must not be empty")
    if len(out) > MAX_IDS:
        raise BulkError(f"At most {MAX_IDS} ids per call (got {len(out)})")
    return out


def _summary(results: List[Dict[str, Any]], dry_run: bool, action: str) -> Dict[str, Any]:
    ok = sum(1 for r in results if r["status"] == "ok")
    return {"action": action, "dry_run": dry_run, "total": len(results), "ok": ok, "failed": len(results) - ok, "results": results}


def _ok(i: int, changed: bool = True) -> Dict[str, Any]:
    return {"id": i, "status": "ok", "changed": changed}


def _fail(i: int, reason: str) -> Dict[str, Any]:
    return {"id": i, "status": "failed", "reason": reason}


def _require_person(db: Session, params: Dict[str, Any]) -> int:
    pid = params.get("person_id")
    if pid is None:
        raise BulkError("person_id is required")
    if not db.query(PersonModel.id).filter(PersonModel.id == int(pid)).first():
        raise BulkError(f"Person {pid} not found")
    return int(pid)


def _require_account(db: Session, params: Dict[str, Any]) -> int:
    aid = params.get("account_id")
    if aid is None:
        raise BulkError("account_id is required")
    if not db.query(AccountModel.id).filter(AccountModel.id == int(aid)).first():
        raise BulkError(f"Account {aid} not found")
    return int(aid)


def bulk_notes(db: Session, ids: Iterable[Any], action: str, params: Optional[Dict[str, Any]] = None, dry_run: bool = False) -> Dict[str, Any]:
    from app.services.embedding_queue import schedule_note_embedding

    params = params or {}
    if action not in NOTE_ACTIONS:
        raise BulkError(f"Unknown action '{action}'. Use one of: {', '.join(NOTE_ACTIONS)}")
    id_list = _ids(ids)
    tag = (str(params.get("tag") or "").strip())
    if action in ("add_tag", "remove_tag") and not tag:
        raise BulkError("tag is required")
    person_id = _require_person(db, params) if action in ("assign_person", "unassign_person") else None
    account_id = _require_account(db, params) if action == "move" else None

    notes = {n.id: n for n in db.query(NoteModel).filter(NoteModel.id.in_(id_list)).all()}
    results: List[Dict[str, Any]] = []
    reindex: List[int] = []
    for i in id_list:
        note = notes.get(i)
        if note is None:
            results.append(_fail(i, "Note not found"))
            continue
        changed = True
        if action == "archive":
            changed = not note.is_archived
        elif action == "unarchive":
            changed = bool(note.is_archived)
        elif action == "add_tag":
            changed = not db.query(NoteTag).filter(NoteTag.note_id == i, NoteTag.tag_name == tag).first()
        elif action == "remove_tag":
            if tag in AUDIT_TAGS:
                results.append(_fail(i, "The import audit tag cannot be removed"))
                continue
            changed = bool(db.query(NoteTag).filter(NoteTag.note_id == i, NoteTag.tag_name == tag).first())
        elif action == "assign_person":
            changed = not db.query(NoteAssignment).filter(NoteAssignment.note_id == i, NoteAssignment.person_id == person_id).first()
        elif action == "unassign_person":
            changed = bool(db.query(NoteAssignment).filter(NoteAssignment.note_id == i, NoteAssignment.person_id == person_id).first())
        elif action == "move":
            changed = note.account_id != account_id
        if changed and not dry_run:
            if action in ("archive", "unarchive"):
                # raw SQL so updated_at does not move (same as the single archive endpoints)
                db.execute(text("UPDATE notes SET is_archived = :v WHERE id = :id"), {"v": 1 if action == "archive" else 0, "id": i})
            else:
                if action == "add_tag":
                    db.add(NoteTag(note_id=i, tag_name=tag))
                elif action == "remove_tag":
                    db.query(NoteTag).filter(NoteTag.note_id == i, NoteTag.tag_name == tag).delete()
                elif action == "assign_person":
                    db.add(NoteAssignment(note_id=i, person_id=person_id))
                elif action == "unassign_person":
                    db.query(NoteAssignment).filter(NoteAssignment.note_id == i, NoteAssignment.person_id == person_id).delete()
                elif action == "move":
                    note.account_id = account_id
                note.updated_at = datetime.utcnow()
                reindex.append(i)
        results.append(_ok(i, changed))
    if not dry_run:
        db.commit()
        for i in reindex:  # after the commit, like PUT /notes/{id}
            schedule_note_embedding(i, db)
    return _summary(results, dry_run, action)


def bulk_action_items(db: Session, ids: Iterable[Any], action: str, params: Optional[Dict[str, Any]] = None, dry_run: bool = False) -> Dict[str, Any]:
    params = params or {}
    if action not in ACTIVITY_ACTIONS:
        raise BulkError(f"Unknown action '{action}'. Use one of: {', '.join(ACTIVITY_ACTIONS)}")
    id_list = _ids(ids)
    status = None
    due: Optional[date] = None
    if action == "set_status":
        try:
            status = ActionItemStatus(params.get("status"))
        except ValueError:
            raise BulkError("status must be one of: " + ", ".join(s.value for s in ActionItemStatus))
    if action == "set_due_date":
        raw = params.get("due_date")
        if raw not in (None, ""):
            try:
                due = raw if isinstance(raw, date) else date.fromisoformat(str(raw))
            except ValueError:
                raise BulkError("due_date must be YYYY-MM-DD or null")
    person_id = _require_person(db, params) if action in ("assign_person", "unassign_person") else None
    account_id = _require_account(db, params) if action == "move" else None

    items = {a.id: a for a in db.query(ActionItemModel).filter(ActionItemModel.id.in_(id_list)).all()}
    results: List[Dict[str, Any]] = []
    for i in id_list:
        item = items.get(i)
        if item is None:
            results.append(_fail(i, "Activity not found"))
            continue
        changed = True
        if action == "archive":
            changed = not item.is_archived
        elif action == "unarchive":
            changed = bool(item.is_archived)
        elif action == "set_status":
            changed = item.status != status
        elif action == "set_due_date":
            try:
                check_due_times(due, None if due is None else item.due_time, None if due is None else item.due_end_time)
            except ValueError as exc:
                results.append(_fail(i, str(exc)))
                continue
            changed = item.due_date != due
        elif action == "assign_person":
            changed = not db.query(ActionItemPerson).filter(ActionItemPerson.action_item_id == i, ActionItemPerson.person_id == person_id).first()
        elif action == "unassign_person":
            changed = bool(db.query(ActionItemPerson).filter(ActionItemPerson.action_item_id == i, ActionItemPerson.person_id == person_id).first())
        elif action == "move":
            changed = item.account_id != account_id
        if changed and not dry_run:
            if action in ("archive", "unarchive"):
                set_activity_archived(db, i, action == "archive")
            elif action == "set_status":
                set_status(item, status)
            elif action == "set_due_date":
                item.due_date = due
                if due is None:
                    item.due_time = item.due_end_time = None
            elif action == "assign_person":
                db.add(ActionItemPerson(action_item_id=i, person_id=person_id))
            elif action == "unassign_person":
                db.query(ActionItemPerson).filter(ActionItemPerson.action_item_id == i, ActionItemPerson.person_id == person_id).delete()
            elif action == "move":
                item.account_id = account_id
        results.append(_ok(i, changed))
    if not dry_run:
        db.commit()
    return _summary(results, dry_run, action)


def bulk_accounts(db: Session, ids: Iterable[Any], action: str, dry_run: bool = False) -> Dict[str, Any]:
    if action not in ACCOUNT_ACTIONS:
        raise BulkError(f"Unknown action '{action}'. Use one of: {', '.join(ACCOUNT_ACTIONS)}")
    id_list = _ids(ids)
    accounts = {a.id: a for a in db.query(AccountModel).filter(AccountModel.id.in_(id_list)).all()}
    results: List[Dict[str, Any]] = []
    for i in id_list:
        acc = accounts.get(i)
        if acc is None:
            results.append(_fail(i, "Account not found"))
            continue
        archived = acc.archived_at is not None
        changed = (action == "archive") != archived
        if changed and not dry_run:
            if action == "archive":
                from app.services.archive_filter import now_utc

                acc.archived_at = now_utc()
            else:
                acc.archived_at = None
        results.append(_ok(i, changed))
    if not dry_run:
        db.commit()
    return _summary(results, dry_run, action)
