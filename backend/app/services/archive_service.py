"""
Archive, restore, impact and purge-content for accounts, people, customers and clusters
=======================================================================================

Shared by the REST endpoints (api/accounts.py, persons.py, customers.py, clusters.py, archive.py) and the
MCP tools (``bublex_archive`` / ``bublex_restore`` / ``bublex_get_account_impact``).

Archive = set ``archived_at`` (idempotent: archiving an archived row keeps the first timestamp). Nothing else is
touched, so restore is exact. ``purge_account_content`` is the only destructive operation: it needs an archived account
and the typed name, takes a database backup first and then deletes the account's notes, activities, opportunities and
files, keeping the account row, its team and its customer contacts.
"""
import logging
import os
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.database import sees_deleted_notes
from app.models.account import Account, person_accounts
from app.models.action_item import ActionItem, ActionItemStatus
from app.models.cluster import Cluster, account_clusters
from app.models.customer import Customer, customer_accounts
from app.models.linkedin import LinkedInContact
from app.models.note import Note
from app.models.note_image import NoteImage
from app.models.note_version import NoteVersion
from app.models.opportunity import Opportunity, OpportunityNote, OpportunityActionItem
from app.models.person import Person
from app.models.recurring_action_item import RecurringActionItem
from app.services.archive_filter import now_utc

logger = logging.getLogger(__name__)

KINDS = {"account": Account, "person": Person, "customer": Customer, "cluster": Cluster}
PURGE_PARTS = ("notes", "activities", "opportunities", "files")


class PurgeError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status = status
        self.detail = detail


def set_archived(db: Session, row, archived: bool):
    """Archive (keep the first timestamp when already archived) or restore a row; commits."""
    if archived:
        if row.archived_at is None:
            row.archived_at = now_utc()
    else:
        row.archived_at = None
    db.commit()
    db.refresh(row)
    return row


def archive_row(db: Session, kind: str, entity_id: int, archived: bool):
    """MCP/REST helper: the updated row, or None when it does not exist."""
    model = KINDS[kind]
    row = db.query(model).filter(model.id == entity_id).first()
    if row is None:
        return None
    return set_archived(db, row, archived)


def _count(db: Session, query) -> int:
    return int(db.execute(query).scalar() or 0)


@sees_deleted_notes
def account_impact(db: Session, account: Account) -> Dict[str, Any]:
    """What archive / purge / delete of this account touches."""
    aid = account.id
    note_ids = select(Note.id).where(Note.account_id == aid)
    action_ids = select(ActionItem.id).where(ActionItem.account_id == aid)
    opp_ids = select(Opportunity.id).where(Opportunity.account_id == aid)
    counts = {
        "notes": _count(db, select(func.count(Note.id)).where(Note.account_id == aid)),
        "notes_sensitive": _count(db, select(func.count(Note.id)).where(Note.account_id == aid, Note.is_sensitive.is_(True))),
        "note_versions": _count(db, select(func.count(NoteVersion.id)).where(NoteVersion.note_id.in_(note_ids))),
        "activities": _count(db, select(func.count(ActionItem.id)).where(ActionItem.account_id == aid)),
        "activities_open": _count(
            db,
            select(func.count(ActionItem.id)).where(
                ActionItem.account_id == aid,
                ActionItem.is_archived.is_(False),
                ActionItem.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]),
            ),
        ),
        "opportunities": _count(db, select(func.count(Opportunity.id)).where(Opportunity.account_id == aid)),
        "files": _count(db, select(func.count()).select_from(NoteImage).where(NoteImage.note_id.in_(note_ids))),
        "team": _count(db, select(func.count()).select_from(person_accounts).where(person_accounts.c.account_id == aid)),
        "customers": _count(db, select(func.count()).select_from(customer_accounts).where(customer_accounts.c.account_id == aid)),
        "linkedin_contacts": _count(db, select(func.count(LinkedInContact.id)).where(LinkedInContact.account_id == aid)),
        "recurring_activities": _count(db, select(func.count(RecurringActionItem.id)).where(RecurringActionItem.account_id == aid)),
    }
    notes_elsewhere = _count(
        db,
        select(func.count()).select_from(OpportunityNote)
        .join(Opportunity, Opportunity.id == OpportunityNote.opportunity_id)
        .where(OpportunityNote.note_id.in_(note_ids), Opportunity.account_id != aid),
    ) + _count(
        db,
        select(func.count()).select_from(OpportunityActionItem)
        .join(Opportunity, Opportunity.id == OpportunityActionItem.opportunity_id)
        .where(OpportunityActionItem.action_item_id.in_(action_ids), Opportunity.account_id != aid),
    )
    opps_elsewhere = _count(
        db,
        select(func.count(func.distinct(OpportunityNote.opportunity_id)))
        .join(Note, Note.id == OpportunityNote.note_id)
        .where(OpportunityNote.opportunity_id.in_(opp_ids), Note.account_id != aid),
    )
    return {
        "account": {"id": account.id, "name": account.name, "archived_at": account.archived_at},
        "counts": counts,
        "other_accounts_links": {
            "notes_linked_to_other_accounts": notes_elsewhere,
            "opportunities_linking_elsewhere": opps_elsewhere,
        },
    }


def _backup_directory(db: Session) -> str:
    from app import config
    from app.models.backup_settings import BackupSettings
    from app.services import backup_service

    row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
    folder = backup_service.resolve_backup_dir(row.backup_directory if row else config.BACKUP_DIR)
    # The backup folder may be unreachable (macOS privacy block on cloud storage, unmounted drive):
    # then the safety copy goes next to the database, so a purge never runs without one.
    try:
        os.makedirs(folder, exist_ok=True)
        os.listdir(folder)
        if os.access(folder, os.W_OK):
            return folder
    except OSError:
        pass
    from app import db_backup
    local = os.path.join(os.path.dirname(db_backup.resolve_sqlite_path()), "pre-purge-backups")
    os.makedirs(local, exist_ok=True)
    return local


def take_backup(db: Session, account_id: int) -> str:
    """Online SQLite backup into the normal backups folder; raises PurgeError when it fails."""
    from app import db_backup
    from app.models.backup_settings import BackupSettings
    from app.services import backup_service

    stamp = datetime.now().strftime("%Y-%m-%d_%H%M%S")
    folder = _backup_directory(db)
    row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
    encrypted = bool(row and row.encrypt_backups)
    passphrase = None
    if encrypted:
        passphrase, _ = backup_service.load_passphrase()
        if not passphrase:
            raise PurgeError(500, "Backups are set to be encrypted but no passphrase is available; nothing was deleted")
    suffix = ".db" + (backup_service.ENCRYPTED_SUFFIX if encrypted else "")
    dest = os.path.join(folder, f"pre-purge-account-{account_id}-{stamp}{suffix}")
    source = db_backup.resolve_sqlite_path()
    try:
        # the session may hold uncommitted state; the online backup reads the committed snapshot
        db.commit()
        if encrypted:
            backup_service.backup_sqlite_encrypted(source, dest, passphrase)
        else:
            db_backup.backup_sqlite(source, dest)
    except Exception as exc:  # noqa: BLE001 - any failure aborts before deleting
        raise PurgeError(500, f"Backup failed, nothing was deleted: {exc}")
    if not os.path.exists(dest):
        raise PurgeError(500, "Backup file was not created, nothing was deleted")
    return dest


@sees_deleted_notes
def purge_account_content(db: Session, account: Account, confirm_name: str, include: Optional[Iterable[str]] = None) -> Dict[str, Any]:
    """Permanently delete content of an ARCHIVED account (see module docstring); returns backup path and counts."""
    from app.api.opportunities import purge_account_refs
    from app.services.embedding_queue import forget_notes
    from app.services.image_refs import rehome_shared_images

    if account.archived_at is None:
        raise PurgeError(409, "Archive the account first; content can only be purged from an archived account")
    if confirm_name != account.name:
        raise PurgeError(422, "confirm_name must match the account name exactly")
    parts = list(include) if include is not None else list(PURGE_PARTS)
    unknown = [p for p in parts if p not in PURGE_PARTS]
    if unknown:
        raise PurgeError(422, f"Unknown parts: {', '.join(unknown)} (allowed: {', '.join(PURGE_PARTS)})")
    parts_set = set(parts)

    backup_path = take_backup(db, account.id)
    aid = account.id
    deleted = {"notes": 0, "activities": 0, "opportunities": 0, "files": 0}
    forgotten_notes: List[int] = []
    try:
        note_ids = [r[0] for r in db.query(Note.id).filter(Note.account_id == aid).all()]
        if parts_set & {"files", "notes"}:
            rehome_shared_images(db, note_ids)  # pictures that notes of other accounts use stay with those notes
        if "files" in parts_set and note_ids:
            images = db.query(NoteImage).filter(NoteImage.note_id.in_(note_ids)).all()
            deleted["files"] = len(images)
            for image in images:
                db.delete(image)
        # deals on other accounts may link this account's notes/activities
        if "notes" in parts_set or "activities" in parts_set:
            purge_account_refs(db, aid)
        if "notes" in parts_set:
            if "files" not in parts_set and note_ids:
                deleted["files"] = db.query(NoteImage).filter(NoteImage.note_id.in_(note_ids)).count()
            for note in db.query(Note).filter(Note.account_id == aid).all():
                db.delete(note)
                deleted["notes"] += 1
            forgotten_notes = note_ids
        if "activities" in parts_set:
            for item in db.query(ActionItem).filter(ActionItem.account_id == aid).all():
                db.delete(item)
                deleted["activities"] += 1
            for template in db.query(RecurringActionItem).filter(RecurringActionItem.account_id == aid).all():
                db.delete(template)
        if "opportunities" in parts_set:
            for opp in db.query(Opportunity).filter(Opportunity.account_id == aid).all():
                db.delete(opp)
                deleted["opportunities"] += 1
        db.commit()
    except Exception:
        db.rollback()
        raise
    forget_notes(forgotten_notes)  # after the commit; never raises
    return {"backup_path": backup_path, "deleted": deleted}


def archive_overview(db: Session) -> Dict[str, Any]:
    """Everything archived in one answer (GET /api/archive without ``kind``), not paged and without the old cap of
    500 notes and 500 activities. The Archive page uses the paged ``archive_browse.browse`` instead."""
    from app.services.archive_browse import kind_counts

    accounts = db.query(Account).filter(Account.archived_at.isnot(None)).order_by(Account.name).all()
    ids = [a.id for a in accounts]

    def grouped(model) -> Dict[int, int]:
        if not ids:
            return {}
        rows = db.query(model.account_id, func.count(model.id)).filter(model.account_id.in_(ids)).group_by(model.account_id).all()
        return {a: c for a, c in rows}

    notes, acts, opps = grouped(Note), grouped(ActionItem), grouped(Opportunity)
    # Archived notes of accounts that are still active (a merge archives its originals, a note's own
    # Archive does too); titles only, never content. Notes of archived accounts come back with the account.
    note_rows = (
        db.query(Note.id, Note.title, Note.account_id, Note.is_sensitive, Note.updated_at, Account.name)
        .join(Account, Account.id == Note.account_id)
        .filter(Note.is_archived.is_(True), Account.archived_at.is_(None))
        .order_by(Note.updated_at.desc())
        .all()
    )
    act_rows = (
        db.query(ActionItem.id, ActionItem.title, ActionItem.account_id, ActionItem.archived_at, ActionItem.archived_by, ActionItem.status, Account.name)
        .outerjoin(Account, Account.id == ActionItem.account_id)
        .filter(ActionItem.is_archived.is_(True), or_(Account.id.is_(None), Account.archived_at.is_(None)))
        .order_by(ActionItem.archived_at.desc())
        .all()
    )
    return {
        "counts": kind_counts(db, include_private=True),
        "activities": [
            {"id": a[0], "title": a[1], "account_id": a[2], "account_name": a[6], "archived_at": a[3],
             "archived_by": a[4], "status": getattr(a[5], "value", a[5])}
            for a in act_rows
        ],
        "notes": [
            {"id": n[0], "title": n[1], "account_id": n[2], "account_name": n[5], "is_sensitive": bool(n[3]), "archived_at": n[4]}
            for n in note_rows
        ],
        "accounts": [
            {
                "id": a.id,
                "name": a.name,
                "archived_at": a.archived_at,
                "counts": {"notes": notes.get(a.id, 0), "activities": acts.get(a.id, 0), "opportunities": opps.get(a.id, 0)},
            }
            for a in accounts
        ],
        "persons": [
            {"id": p.id, "name": p.name, "archived_at": p.archived_at}
            for p in db.query(Person).filter(Person.archived_at.isnot(None)).order_by(Person.name).all()
        ],
        "customers": [
            {"id": c.id, "name": c.name, "archived_at": c.archived_at}
            for c in db.query(Customer).filter(Customer.archived_at.isnot(None)).order_by(Customer.name).all()
        ],
        "clusters": [
            {
                "id": c.id,
                "name": c.name,
                "archived_at": c.archived_at,
                "accounts": [{"id": a.id, "name": a.name} for a in c.accounts],
            }
            for c in db.query(Cluster).filter(Cluster.archived_at.isnot(None)).order_by(Cluster.name).all()
        ],
    }
