"""
Account export and import ("account handover bundles", issue #113)
===================================================================

Pure functions over a SQLAlchemy session, no HTTP, no files, no encryption. The REST/MCP layer
reads or writes the bundle (a plain ``dict``, format in ``app/schemas/account_export.py``) and
decides about encryption; this module guarantees that

* an export only ever contains rows that belong to the exported account (people and customer
  contacts are included only when this account's notes, activities or team refer to them),
* sensitive notes are left out by default (placeholder with no title and no content) and are only
  written when the caller says the bundle is encrypted (``include_sensitive`` together with
  ``encrypted=False`` raises ``SensitiveRequiresEncryption``),
* an import never overwrites or deletes anything and can be repeated safely.

Public API
----------
``export_account(db, account_id, sections, include_sensitive=False, encrypted=False,
include_attachments=True, max_attachment_mb=25) -> dict``
``preview_import(db, bundle, options) -> dict``      dry run, writes nothing
``import_bundle(db, bundle, options) -> dict``       writes, commits once, queues re-indexing

Identity: fingerprints, never database ids
------------------------------------------
Ids differ between instances, so everything is matched by content:

====================  ==============================================================
notes                 sha256(title, created_at, content), per target account
activities            (title, due_date, created_at), per target account
recurring templates   (title, recurrence_pattern, created_at), per target account
opportunities         link URL (title when there is no link), per target account
people                name, case-insensitive (people are global, not per account)
customer contacts     e-mail, then name (a name match is refused when both have different e-mails)
tags, clusters        name
====================  ==============================================================

Note fingerprints ignore the id inside ``/api/images/<id>`` links because attachments may get a
new id when the id is taken on the receiving side. Timestamps are compared as UTC ISO strings.

Import modes (``options["mode"]``)
----------------------------------
``merge`` (default)  Additive and idempotent: anything with a known fingerprint is skipped and
                     counted under ``skipped_existing``; importing the same bundle twice creates
                     nothing the second time. Target: ``target_account_id``, else the account
                     with the same name, else a new account.
``replace``          Like merge, but first archives (``is_archived``; nothing is deleted) the
                     account's notes, activities, recurring templates and opportunities of the
                     selected sections that are NOT in the bundle. Items that are in the bundle
                     stay as they are, so replacing twice is also a no-op.
``new``              Always a fresh account "<Name> (imported YYYY-MM-DD)". A bundle whose
                     ``bundle_id`` was imported before needs ``allow_reimport=True``.

Other options: ``sections`` (default: all sections in the bundle), ``people`` and ``customers``
(``match_or_create`` default, ``match_only``; customers also ``skip``), ``target_account_id``,
``allow_reimport``. Sections that are not selected are ignored; ``attachments``,
``note_versions`` and ``note_links`` need ``notes``; without ``people`` / ``customers`` notes and
activities are imported without those assignments.

Each successful import writes an ``account_imports`` row and a normal note "Account import
<date>" (tag ``bublex:audit``, cannot be deleted, see ``services/audit_note.py``) and queues the
new notes for indexing (``reindex_queued``). Sensitive notes appear in the audit note and in the
warnings by title only, never by content.
"""
from app.services.entity_history import as_source
import base64
import binascii
import hashlib
import json
import logging
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta, timezone
from typing import Any, Callable, Dict, Iterable, List, Optional, Tuple

from sqlalchemy import not_, or_, text
from sqlalchemy.orm import Session

from app.database import including_deleted_notes
from app.models.account import Account, OPPORTUNITY_STAGES, normalize_opportunity_extras
from app.models.account_import import AccountImport
from app.models.action_item import ActionItem, ActionItemNote, ActionItemPerson, ActionItemStatus
from app.models.cluster import Cluster
from app.models.customer import Customer
from app.models.note import Note, NoteAssignment, NoteTag
from app.models.note_image import NoteImage
from app.models.note_link import NoteLink, NoteLinkType
from app.models.note_version import NoteVersion
from app.models.opportunity import Opportunity, OpportunityActionItem, OpportunityNote
from app.models.person import Person
from app.models.recurring_action_item import RecurrencePattern, RecurringActionItem
from app.models.role import Role
from app.services.attachment_store import AttachmentFileMissing
from app.schemas.account_export import (
    NOTE_DEPENDENT_SECTIONS,
    SCHEMA_VERSION,
    SECTIONS,
    AccountBundle,
    BundleFormatError,
    parse_bundle,
)
from app.services import image_refs
from app.services.audit_note import AUDIT_TAG, AUDIT_TAGS

logger = logging.getLogger(__name__)

IMPORT_MODES = ("merge", "replace", "new")
_IMAGE_URL = re.compile(r"/api/images/[0-9A-Za-z-]{8,}")


class AccountExportError(ValueError):
    """Base class of the errors raised by this module (all carry a user-facing message)."""


class AccountNotFoundError(AccountExportError):
    """The account to export does not exist."""


class SensitiveRequiresEncryption(AccountExportError):
    """Sensitive notes may only be exported into an encrypted bundle."""


class ImportBlocked(AccountExportError):
    """The import cannot run; ``blockers`` lists the reasons (the same list a preview shows)."""

    def __init__(self, blockers: List[str]):
        super().__init__("; ".join(blockers))
        self.blockers = list(blockers)


# --------------------------------------------------------------------------- small helpers


def _dt(value: Any) -> Optional[datetime]:
    """Any datetime/ISO string -> naive UTC datetime (the way the database stores timestamps)."""
    if value in (None, ""):
        return None
    if isinstance(value, str):
        try:
            value = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
        except ValueError:
            return None
    if isinstance(value, date) and not isinstance(value, datetime):
        value = datetime(value.year, value.month, value.day)
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    return value


def _ts(value: Any) -> Optional[str]:
    """Normalised UTC ISO string of a timestamp (the form used in bundles and fingerprints)."""
    parsed = _dt(value)
    return parsed.isoformat() if parsed else None


def _date(value: Any) -> Optional[date]:
    if value in (None, ""):
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value).strip()[:10])
    except ValueError:
        return None


def _time(value: Any) -> Optional[time]:
    if value in (None, ""):
        return None
    if isinstance(value, time):
        return value
    try:
        return time.fromisoformat(str(value).strip())
    except ValueError:
        return None


def _iso(value: Any) -> Optional[str]:
    return value.isoformat() if value is not None else None


def _norm_images(content: Optional[str]) -> str:
    return _IMAGE_URL.sub("/api/images/_", content or "")


def note_fingerprint(title: Optional[str], created_at: Any, content: Optional[str]) -> str:
    """sha256 over title, creation time (UTC) and content; the identity of a note across instances."""
    raw = "\x1f".join([title or "", _ts(created_at) or "", _norm_images(content)])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def activity_fingerprint(title: Optional[str], due_date: Any, created_at: Any) -> Tuple[str, str, str]:
    """(title, due_date, created_at) of an activity."""
    due = _date(due_date)
    return (title or "", due.isoformat() if due else "", _ts(created_at) or "")


def recurring_fingerprint(title: Optional[str], pattern: Any, created_at: Any) -> Tuple[str, str, str]:
    value = pattern.value if hasattr(pattern, "value") else (pattern or "")
    return (title or "", str(value).lower(), _ts(created_at) or "")


def opportunity_key(link: Optional[str], title: Optional[str]) -> Tuple[str, str]:
    """Link URL identifies an opportunity; the title only when there is no link."""
    clean = (link or "").strip().rstrip("/")
    return ("link", clean) if clean else ("title", (title or "").strip())


def normalize_sections(sections: Optional[Iterable[str]], default: Iterable[str] = SECTIONS) -> List[str]:
    """Validate a section selection and return it in canonical order (unknown names raise)."""
    chosen = list(default) if sections is None else list(sections)
    unknown = sorted({s for s in chosen if s not in SECTIONS})
    if unknown:
        raise AccountExportError(f"Unknown section(s): {', '.join(unknown)}. Valid sections: {', '.join(SECTIONS)}.")
    return [s for s in SECTIONS if s in chosen]


def _drop_dependent_sections(selected: List[str], warnings: List[str], verb: str) -> List[str]:
    if "notes" in selected:
        return selected
    dropped = [s for s in selected if s in NOTE_DEPENDENT_SECTIONS]
    if dropped:
        warnings.append(
            f"{', '.join(dropped)} {'is' if len(dropped) == 1 else 'are'} ignored: "
            f"{'it needs' if len(dropped) == 1 else 'they need'} the notes section, which is not selected."
        )
    return [s for s in selected if s not in NOTE_DEPENDENT_SECTIONS]


def _chunks(items: List[Any], size: int = 500) -> Iterable[List[Any]]:
    for start in range(0, len(items), size):
        yield items[start:start + size]


def _audit_note_ids(db: Session, account_id: int) -> set:
    rows = (
        db.query(NoteTag.note_id)
        .join(Note, Note.id == NoteTag.note_id)
        .filter(Note.account_id == account_id, NoteTag.tag_name.in_(AUDIT_TAGS))
        .all()
    )
    return {row[0] for row in rows}


# --------------------------------------------------------------------------- export


@dataclass
class SharedExport:
    """People and contacts live outside the bundle; ``*_ref`` returns (and registers) the ref of a record.

    ``note_refs`` / ``activity_refs`` / ``opportunity_refs`` are filled with database id -> (account id, ref), so the
    caller can write the links between two accounts, which no single bundle can hold.
    """

    person_ref: Callable[[Person], str]
    customer_ref: Callable[[Customer], str]
    note_refs: Dict[int, Tuple[int, str]] = field(default_factory=dict)
    activity_refs: Dict[int, Tuple[int, str]] = field(default_factory=dict)
    opportunity_refs: Dict[int, Tuple[int, str]] = field(default_factory=dict)


@dataclass
class SharedImport:
    """The account, people and contacts a share file import already resolved (None: created by the real run)."""

    account: Optional[Account]
    account_name: str
    persons: Dict[str, Optional[Person]]
    customers: Dict[str, Optional[Customer]]


def export_account(
    db: Session,
    account_id: int,
    sections: Optional[Iterable[str]] = None,
    include_sensitive: bool = False,
    encrypted: bool = False,
    include_attachments: bool = True,
    max_attachment_mb: float = 25,
    shared: Optional[SharedExport] = None,
) -> Dict[str, Any]:
    """Build the bundle (a JSON-ready dict) of one account.

    ``shared`` is set when the bundle is one of several inside a share file (``share_service``): people and
    customer contacts are then written once for the whole file, and the bundle only refers to them.

    Only rows of ``account_id`` are read; nothing of any other account ends up in the result
    (except a picture that a note of this account shows but a note of another account owns: copied text).
    ``include_sensitive=True`` is refused unless ``encrypted=True`` (the caller guarantees that
    the bundle is encrypted before it leaves the machine).
    """
    if include_sensitive and not encrypted:
        raise SensitiveRequiresEncryption(
            "Sensitive notes can only be exported into an encrypted bundle. "
            "Set a passphrase or leave the sensitive notes out."
        )
    selected = normalize_sections(sections)
    warnings: List[str] = []
    selected = _drop_dependent_sections(selected, warnings, "exported")
    if "attachments" in selected and not include_attachments:
        selected.remove("attachments")
        warnings.append("Attachments were left out on request; images in note texts will show as broken links.")

    account = db.query(Account).filter(Account.id == account_id).first()
    if account is None:
        raise AccountNotFoundError(f"Account {account_id} not found.")

    want = set(selected)
    audit_ids = _audit_note_ids(db, account.id)
    max_bytes = int(max_attachment_mb * 1024 * 1024)

    people: Dict[int, Dict[str, Any]] = {}
    customers: Dict[int, Dict[str, Any]] = {}
    team_person_ids = {p.id for p in account.assigned_persons}
    team_customer_ids = {c.id for c in account.assigned_customers}

    def add_person(person: Person) -> Optional[str]:
        if shared is not None:
            return shared.person_ref(person)
        if person.id not in people:
            people[person.id] = {
                "name": person.name,
                "role": person.role.name if person.role is not None else (person.role_type or None),
                "on_account": person.id in team_person_ids,
            }
        return None

    def add_customer(customer: Customer) -> str:
        if shared is not None:
            return shared.customer_ref(customer)
        if customer.id not in customers:
            customers[customer.id] = {
                "ref": f"c{len(customers) + 1}",
                "name": customer.name,
                "title": customer.title,
                "email": customer.email,
                "phone": customer.phone,
                "address": customer.address,
                "on_account": customer.id in team_customer_ids,
            }
        return customers[customer.id]["ref"]

    if "people" in want:
        for person in account.assigned_persons:
            add_person(person)
    if "customers" in want:
        for customer in account.assigned_customers:
            add_customer(customer)

    # ---- notes
    note_ref: Dict[int, str] = {}  # exported (non-redacted) note id -> ref
    note_entries: List[Dict[str, Any]] = []
    all_tags: set = set()
    redacted = 0
    if "notes" in want:
        notes = [
            n for n in db.query(Note).filter(Note.account_id == account.id).order_by(Note.position, Note.id).all()
            if n.id not in audit_ids
        ]
        refs = {n.id: f"n{index}" for index, n in enumerate(notes, start=1)}
        for n in notes:
            if include_sensitive or not n.is_sensitive:
                note_ref[n.id] = refs[n.id]
        exported_ids = list(note_ref)
        if shared is not None:
            shared.note_refs.update({note_id: (account.id, ref) for note_id, ref in note_ref.items()})

        images_by_note: Dict[int, List[NoteImage]] = {}
        if "attachments" in want and exported_ids:
            for chunk in _chunks(exported_ids):
                images = db.query(NoteImage).filter(NoteImage.note_id.in_(chunk))
                if "note_versions" not in want:  # pictures the notes no longer show belong to their old versions
                    images = images.filter(not_(image_refs.only_in_history()))
                for image in images.order_by(NoteImage.created_at, NoteImage.id):
                    images_by_note.setdefault(image.note_id, []).append(image)
            # A picture in the text can belong to a note that is not exported (copied text): it goes with this note.
            packed = {image.id for images in images_by_note.values() for image in images}
            for n in notes:
                missing = image_refs.image_ids_in(n.content) - packed if n.id in note_ref else set()
                if missing:
                    for image in db.query(NoteImage).filter(NoteImage.id.in_(missing), image_refs.is_picture()).order_by(NoteImage.created_at, NoteImage.id):
                        images_by_note.setdefault(n.id, []).append(image)
                        packed.add(image.id)
        versions_by_note: Dict[int, List[NoteVersion]] = {}
        if "note_versions" in want and exported_ids:
            for chunk in _chunks(exported_ids):
                for version in db.query(NoteVersion).filter(NoteVersion.note_id.in_(chunk)).order_by(NoteVersion.version_number):
                    versions_by_note.setdefault(version.note_id, []).append(version)
        links_by_note: Dict[int, List[Dict[str, str]]] = {}
        omitted_links = 0
        if "note_links" in want and exported_ids:
            for chunk in _chunks(exported_ids):
                for link in db.query(NoteLink).filter(NoteLink.source_note_id.in_(chunk)).order_by(NoteLink.id):
                    if link.target_note_id in note_ref:
                        links_by_note.setdefault(link.source_note_id, []).append(
                            {"target_ref": note_ref[link.target_note_id], "link_type": link.link_type}
                        )
                    else:
                        omitted_links += 1
            if omitted_links and shared is None:  # a share file writes these links itself
                warnings.append(
                    f"{omitted_links} link(s) to notes outside this export (other accounts or left-out sensitive notes) were not included."
                )

        for n in notes:
            if n.id not in note_ref:
                redacted += 1
                note_entries.append({"ref": refs[n.id], "redacted": True, "is_sensitive": True})
                continue
            tag_names = sorted({t.tag_name for t in n.tags if t.tag_name and t.tag_name not in AUDIT_TAGS})
            person_names: List[str] = []
            person_refs: List[str] = []
            if "people" in want:
                for assignment in n.assignments:
                    if assignment.person is not None:
                        ref = add_person(assignment.person)
                        if ref:
                            person_refs.append(ref)
                        person_names.append(assignment.person.name)
            customer_refs: List[str] = []
            if "customers" in want:
                customer_refs = [add_customer(c) for c in n.assigned_customers]
            if "tags" in want:
                all_tags.update(tag_names)
            attachments = []
            for image in images_by_note.get(n.id, []):
                try:
                    data = image.data or b""
                except AttachmentFileMissing:
                    warnings.append(f"Attachment '{image.original_filename or image.filename}' of note {refs[n.id]} was left out: its file is missing.")
                    continue
                size = len(data)
                entry = {
                    "id": image.id,
                    "filename": image.filename,
                    "mime": image.mime_type,
                    "size": size,
                    "kind": image.kind,
                    "original_filename": image.original_filename,
                    "vectorize": image.vectorize,
                    "extracted_text": image.extracted_text,
                    "extraction_status": image.extraction_status,
                    "created_at": _ts(image.created_at),
                }
                if size > max_bytes:
                    entry["skipped_reason"] = "too_large"
                    warnings.append(
                        f"Attachment '{image.original_filename or image.filename}' of note {refs[n.id]} is {size // (1024 * 1024)} MB "
                        f"and was left out (limit {max_attachment_mb:g} MB)."
                    )
                else:
                    entry["data_b64"] = base64.b64encode(data).decode("ascii")
                attachments.append(entry)
            note_entries.append({
                "ref": refs[n.id],
                "redacted": False,
                "is_sensitive": bool(n.is_sensitive),
                "title": n.title,
                "content": n.content,
                "meeting_type": n.meeting_type,
                "due_date": _iso(n.due_date),
                "created_at": _ts(n.created_at),
                "updated_at": _ts(n.updated_at),
                "is_archived": bool(n.is_archived),
                "tags": tag_names if "tags" in want else [],
                "person_names": person_names,
                "person_refs": person_refs,
                "customer_refs": customer_refs,
                "parent_ref": note_ref.get(n.parent_note_id) if n.parent_note_id else None,
                "location_city": n.location_city,
                "location_address": n.location_address,
                "versions": [
                    {
                        "version_number": v.version_number,
                        "title": v.title,
                        "content": v.content,
                        "created_by": v.created_by,
                        "created_at": _ts(v.created_at),
                        "change_summary": v.change_summary,
                    }
                    for v in versions_by_note.get(n.id, [])
                ],
                "links": links_by_note.get(n.id, []),
                "attachments": attachments,
            })
        if redacted:
            warnings.append(f"{redacted} sensitive note(s) were left out and appear as placeholders only.")

    # ---- recurring templates and activities
    recurring_ref: Dict[int, str] = {}
    recurring_entries: List[Dict[str, Any]] = []
    if "recurring" in want:
        templates = (
            db.query(RecurringActionItem)
            .filter(RecurringActionItem.account_id == account.id)
            .order_by(RecurringActionItem.id)
            .all()
        )
        for index, t in enumerate(templates, start=1):
            recurring_ref[t.id] = f"r{index}"
            recurring_entries.append({
                "ref": f"r{index}",
                "title": t.title,
                "description": t.description,
                "recurrence_pattern": t.recurrence_pattern.value,
                "recurrence_day": t.recurrence_day,
                "is_active": bool(t.is_active),
                "is_archived": bool(t.is_archived),
                "last_generated_date": _iso(t.last_generated_date),
                "next_generation_date": _iso(t.next_generation_date),
                "created_at": _ts(t.created_at),
            })

    activity_ref: Dict[int, str] = {}
    activity_entries: List[Dict[str, Any]] = []
    if "activities" in want:
        items = db.query(ActionItem).filter(ActionItem.account_id == account.id).order_by(ActionItem.position, ActionItem.id).all()
        for index, a in enumerate(items, start=1):
            activity_ref[a.id] = f"a{index}"
            if shared is not None:
                shared.activity_refs[a.id] = (account.id, f"a{index}")
            person_names = []
            person_refs = []
            if "people" in want:
                for assignment in a.person_assignments:
                    if assignment.person is not None:
                        ref = add_person(assignment.person)
                        if ref:
                            person_refs.append(ref)
                        person_names.append(assignment.person.name)
            activity_entries.append({
                "ref": f"a{index}",
                "title": a.title,
                "description": a.description,
                "status": a.status.value,
                "due_date": _iso(a.due_date),
                "due_time": _iso(a.due_time),
                "due_end_time": _iso(a.due_end_time),
                "include_in_calendar": a.include_in_calendar is not False,
                "created_at": _ts(a.created_at),
                "updated_at": _ts(a.updated_at),
                "archived_by": a.archived_by,
                "auto_archive_exempt": bool(a.auto_archive_exempt),
                "completed_at": _ts(a.completed_at),
                "is_archived": bool(a.is_archived),
                "archived_at": _ts(a.archived_at),
                "person_names": person_names,
                "person_refs": person_refs,
                "note_refs": [note_ref[l.note_id] for l in a.note_assignments if l.note_id in note_ref],
                "customer_refs": [add_customer(c) for c in a.assigned_customers] if "customers" in want else [],
                "recurring_ref": recurring_ref.get(a.parent_recurring_id) if a.parent_recurring_id else None,
            })

    opportunity_entries: List[Dict[str, Any]] = []
    if "opportunities" in want:
        rows = (
            db.query(Opportunity)
            .filter(Opportunity.account_id == account.id)
            .order_by(Opportunity.position, Opportunity.id)
            .all()
        )
        for index, o in enumerate(rows, start=1):
            if shared is not None:
                shared.opportunity_refs[o.id] = (account.id, f"o{index}")
            opportunity_entries.append({
                "ref": f"o{index}",
                "title": o.title,
                "link": o.link,
                "stage": o.stage,
                "outcome": o.outcome,
                "amount": o.amount,
                "currency": o.currency,
                "last_checked": _iso(o.last_checked),
                "archived": bool(o.archived),
                "created_at": _ts(o.created_at),
                "updated_at": _ts(o.updated_at),
                "note_refs": [note_ref[nid] for nid in o.note_ids if nid in note_ref],
                "activity_refs": [activity_ref[aid] for aid in o.action_item_ids if aid in activity_ref],
            })

    from app.version import git_info, version_info

    info = version_info()
    bundle = AccountBundle(
        schema_version=SCHEMA_VERSION,
        bundle_id=str(uuid.uuid4()),
        exported_at=datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        source={"app_version": info.get("version"), "git_commit": git_info().get("commit"), "instance": "bublex"},
        sections=selected,
        contains_sensitive=bool(include_sensitive and any(e.get("is_sensitive") and not e.get("redacted") for e in note_entries)),
        export_warnings=warnings,
        account={
            "name": account.name,
            "color": account.color,
            "icon_name": account.icon_name,
            "icon_color": account.icon_color,
            "location_city": account.location_city,
            "location_address": account.location_address,
            "regional_zuordnung": account.regional_zuordnung,
            "is_personal": bool(account.is_personal),
            "created_at": _ts(account.created_at),
        },
        clusters=sorted(c.name for c in account.clusters) if "clusters" in want else [],
        tags=sorted(all_tags) if "tags" in want else [],
        people=sorted(people.values(), key=lambda p: p["name"].casefold()) if "people" in want else [],
        customers=list(customers.values()) if "customers" in want else [],
        notes=note_entries,
        activities=activity_entries,
        recurring=recurring_entries,
        opportunities=opportunity_entries,
    )
    return bundle.model_dump(mode="json")


# --------------------------------------------------------------------------- import


def _default_options(bundle: AccountBundle, options: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    opts = dict(options or {})
    mode = opts.get("mode") or "merge"
    if mode not in IMPORT_MODES:
        raise AccountExportError(f"Unknown import mode '{mode}'. Use merge, replace or new.")
    people = opts.get("people") or "match_or_create"
    if people not in ("match_or_create", "match_only"):
        raise AccountExportError(f"Unknown people option '{people}'. Use match_or_create or match_only.")
    customers = opts.get("customers") or "match_or_create"
    if customers not in ("match_or_create", "match_only", "skip"):
        raise AccountExportError(f"Unknown customers option '{customers}'. Use match_or_create, match_only or skip.")
    requested = normalize_sections(opts.get("sections"), default=[s for s in bundle.sections if s in SECTIONS])
    return {
        "mode": mode,
        "sections": requested,
        "target_account_id": opts.get("target_account_id"),
        "people": people,
        "customers": customers,
        "allow_reimport": bool(opts.get("allow_reimport", False)),
    }


@dataclass
class _NoteSlot:
    """Where a bundle note ended up: an existing or a new note (``note`` is None in a dry run)."""

    note: Optional[Note]
    is_new: bool
    db_id: Optional[int] = None


class _Run:
    """One import (or preview). ``dry`` runs the same decisions without writing anything."""

    def __init__(self, db: Session, bundle: AccountBundle, options: Dict[str, Any], dry: bool, shared: Optional[SharedImport] = None):
        self.db = db
        self.bundle = bundle
        self.opts = options
        self.dry = dry
        self.shared = shared
        self.mode: str = options["mode"]
        self.warnings: List[str] = []
        self.blockers: List[str] = []
        self.created: Dict[str, int] = {}
        self.skipped: Dict[str, int] = {}
        self.archived: Dict[str, int] = {}
        self.redacted = 0
        self.account: Optional[Account] = None
        self.target_name: str = bundle.account.name
        self.new_note_ids: List[int] = []
        self.imported_sensitive_titles: List[str] = []
        self.people_report: List[Dict[str, Any]] = []
        self.customers_report: List[Dict[str, Any]] = []
        self.persons: Dict[str, Optional[Person]] = {}  # casefolded name -> person (None: would be created)
        self.customer_by_ref: Dict[str, Optional[Customer]] = {}
        self.note_slots: Dict[str, _NoteSlot] = {}
        self.new_image_ids: Dict[str, str] = {}  # picture of the file -> its new id, where the old one is taken
        self.recurring_slots: Dict[str, Tuple[Optional[RecurringActionItem], bool]] = {}
        self.activity_slots: Dict[str, Tuple[Optional[ActionItem], bool]] = {}
        self.opportunity_slots: Dict[str, Tuple[Optional[Opportunity], bool]] = {}

        sections = list(options["sections"])
        missing = [s for s in sections if s not in bundle.sections]
        if missing:
            self.warnings.append(f"Not in this bundle, nothing to import: {', '.join(missing)}.")
        sections = [s for s in sections if s in bundle.sections]
        self.sections = _drop_dependent_sections(sections, self.warnings, "imported")
        for name in self.sections:
            self.created[name] = 0
            self.skipped[name] = 0

    # ---- helpers

    def has(self, section: str) -> bool:
        return section in self.sections

    def _bump(self, counter: Dict[str, int], section: str, n: int = 1) -> None:
        counter[section] = counter.get(section, 0) + n

    def persons_of(self, entry) -> List[Person]:
        """The people named on a note or activity: by ref inside a share file, else by name."""
        if self.shared is not None:
            found = [self.shared.persons.get(ref) for ref in dict.fromkeys(entry.person_refs)]
        else:
            found = [self.persons.get(name.strip().casefold()) for name in dict.fromkeys(entry.person_names)]
        return list(dict.fromkeys(p for p in found if p is not None))

    # ---- target account

    def resolve_target(self) -> None:
        if self.shared is not None:
            self.account, self.target_name = self.shared.account, self.shared.account_name
            return
        bundle_name = self.bundle.account.name
        if self.mode == "new":
            self.target_name = f"{bundle_name} (imported {date.today().isoformat()})"
            return
        target_id = self.opts.get("target_account_id")
        if target_id is not None:
            account = self.db.query(Account).filter(Account.id == target_id).first()
            if account is None:
                self.blockers.append(f"Target account {target_id} does not exist.")
                return
            self.account = account
        else:
            candidates = self.db.query(Account).filter(Account.name == bundle_name).order_by(Account.id).all()
            if not candidates:
                lowered = bundle_name.casefold()
                candidates = [a for a in self.db.query(Account).order_by(Account.id).all() if (a.name or "").casefold() == lowered]
            if candidates:
                self.account = candidates[0]
                if len(candidates) > 1:
                    self.warnings.append(
                        f"{len(candidates)} accounts are named '{bundle_name}'; the oldest (id {candidates[0].id}) is used. "
                        "Pick a target account to be sure."
                    )
        if self.account is not None:
            self.target_name = self.account.name
        elif self.mode == "replace":
            self.warnings.append(f"No account named '{bundle_name}' exists yet; it is created and nothing is archived.")

    def prior_imports(self) -> List[Dict[str, Any]]:
        rows = (
            self.db.query(AccountImport)
            .filter(AccountImport.bundle_id == self.bundle.bundle_id)
            .order_by(AccountImport.imported_at.desc(), AccountImport.id.desc())
            .all()
        )
        return [{"imported_at": _ts(r.imported_at), "mode": r.mode, "account_id": r.account_id} for r in rows]

    def create_or_update_account(self) -> None:
        if self.shared is not None:
            return
        meta = self.bundle.account
        if self.account is None:
            self.account = Account(
                name=self.target_name,
                color=meta.color,
                icon_name=meta.icon_name,
                icon_color=meta.icon_color,
                location_city=meta.location_city,
                location_address=meta.location_address,
                regional_zuordnung=meta.regional_zuordnung,
                is_personal=bool(meta.is_personal),
            )
            self.db.add(self.account)
            self.db.flush()
            return
        # Existing account: fill gaps only, never overwrite what the receiver has.
        for field in ("color", "icon_name", "icon_color", "location_city", "location_address", "regional_zuordnung"):
            if not getattr(self.account, field) and getattr(meta, field):
                setattr(self.account, field, getattr(meta, field))

    # ---- people and customers

    def import_people(self) -> None:
        if not self.has("people") or self.shared is not None:
            return
        by_name: Dict[str, Person] = {}
        for person in self.db.query(Person).order_by(Person.id).all():
            by_name.setdefault((person.name or "").strip().casefold(), person)
        roles: Dict[str, Role] = {}
        for entry in self.bundle.people:
            key = entry.name.strip().casefold()
            match = by_name.get(key)
            if match is not None:
                action = "match"
                self._bump(self.skipped, "people")
                self.persons[key] = match
            elif self.opts["people"] == "match_or_create":
                action = "create"
                self._bump(self.created, "people")
                if self.dry:
                    self.persons[key] = None
                else:
                    role = None
                    if entry.role:
                        role = roles.get(entry.role.casefold()) or self.db.query(Role).filter(Role.name == entry.role).first()
                        if role is None:
                            role = next((r for r in self.db.query(Role).all() if r.name.casefold() == entry.role.casefold()), None)
                        if role is None:
                            role = Role(name=entry.role)
                            self.db.add(role)
                            self.db.flush()
                        roles[entry.role.casefold()] = role
                    person = Person(name=entry.name.strip(), role_id=role.id if role else None, role_type=entry.role)
                    self.db.add(person)
                    self.db.flush()
                    by_name[key] = person
                    self.persons[key] = person
            else:
                action = "skip"
            self.people_report.append({
                "name": entry.name,
                "role": entry.role,
                "match": {"id": match.id, "name": match.name} if match is not None else None,
                "action": action,
            })
            if action == "skip":
                self.warnings.append(f"Person '{entry.name}' does not exist here and is not created (match only); assignments to this person are dropped.")
            if not self.dry and entry.on_account and self.persons.get(key) is not None:
                person = self.persons[key]
                if person not in self.account.assigned_persons:
                    self.account.assigned_persons.append(person)

    def import_customers(self) -> None:
        if self.shared is not None:
            self.customer_by_ref = dict(self.shared.customers)
            return
        if not self.has("customers") or self.opts["customers"] == "skip":
            if self.has("customers"):
                self.warnings.append("Customer contacts are skipped on request; notes and activities lose their customer assignments.")
            return
        existing = self.db.query(Customer).order_by(Customer.id).all()
        by_email: Dict[str, Customer] = {}
        by_name: Dict[str, List[Customer]] = {}
        for c in existing:
            if c.email and c.email.strip():
                by_email.setdefault(c.email.strip().casefold(), c)
            by_name.setdefault((c.name or "").strip().casefold(), []).append(c)
        for entry in self.bundle.customers:
            email = (entry.email or "").strip().casefold()
            match = by_email.get(email) if email else None
            if match is None:
                for candidate in by_name.get(entry.name.strip().casefold(), []):
                    cand_email = (candidate.email or "").strip().casefold()
                    if not email or not cand_email or email == cand_email:
                        match = candidate
                        break
            if match is not None:
                action = "match"
                self._bump(self.skipped, "customers")
                customer = match
            elif self.opts["customers"] == "match_or_create":
                action = "create"
                self._bump(self.created, "customers")
                customer = None
                if not self.dry:
                    customer = Customer(
                        name=entry.name.strip(), title=entry.title, email=entry.email, phone=entry.phone, address=entry.address
                    )
                    self.db.add(customer)
                    self.db.flush()
                    if email:
                        by_email.setdefault(email, customer)
                    by_name.setdefault(entry.name.strip().casefold(), []).append(customer)
            else:
                action = "skip"
                customer = None
                self.warnings.append(f"Customer contact '{entry.name}' does not exist here and is not created (match only).")
            if entry.ref and (action != "skip"):
                self.customer_by_ref[entry.ref] = customer
            self.customers_report.append({
                "name": entry.name,
                "email": entry.email,
                "match": {"id": match.id, "name": match.name} if match is not None else None,
                "action": action,
            })
            if not self.dry and entry.on_account and customer is not None and customer not in self.account.assigned_customers:
                self.account.assigned_customers.append(customer)

    def import_clusters(self) -> None:
        if not self.has("clusters"):
            return
        by_name = {c.name.casefold(): c for c in self.db.query(Cluster).all()}
        for name in self.bundle.clusters:
            cluster = by_name.get(name.strip().casefold())
            if cluster is not None:
                self._bump(self.skipped, "clusters")
            else:
                self._bump(self.created, "clusters")
                if not self.dry:
                    cluster = Cluster(name=name.strip())
                    self.db.add(cluster)
                    self.db.flush()
                    by_name[name.strip().casefold()] = cluster
            if not self.dry and cluster is not None and cluster not in self.account.clusters:
                self.account.clusters.append(cluster)

    # ---- replace

    def archive_for_replace(self) -> None:
        if self.mode != "replace":
            return
        for name in ("notes", "activities", "recurring", "opportunities"):
            if self.has(name):
                self.archived[name] = 0
        if self.account is None:
            return
        account_id = self.account.id
        now = datetime.utcnow()
        if self.has("notes"):
            keep = {note_fingerprint(n.title, n.created_at, n.content) for n in self.bundle.notes if not n.redacted}
            audit = _audit_note_ids(self.db, account_id)
            ids = [
                n.id for n in self.db.query(Note).filter(Note.account_id == account_id, Note.is_archived.is_(False))
                if n.id not in audit and note_fingerprint(n.title, n.created_at, n.content) not in keep
            ]
            self.archived["notes"] = len(ids)
            if ids and not self.dry:
                for chunk in _chunks(ids):
                    self.db.query(Note).filter(Note.id.in_(chunk)).update(
                        {"is_archived": True, "updated_at": Note.updated_at}, synchronize_session=False
                    )
        if self.has("activities"):
            keep_a = {activity_fingerprint(a.title, a.due_date, a.created_at) for a in self.bundle.activities}
            ids = [
                a.id for a in self.db.query(ActionItem).filter(ActionItem.account_id == account_id, ActionItem.is_archived.is_(False))
                if activity_fingerprint(a.title, a.due_date, a.created_at) not in keep_a
            ]
            self.archived["activities"] = len(ids)
            if ids and not self.dry:
                for chunk in _chunks(ids):
                    self.db.query(ActionItem).filter(ActionItem.id.in_(chunk)).update(
                        {"is_archived": True, "archived_at": now, "archived_by": "user", "updated_at": ActionItem.updated_at},
                        synchronize_session=False,
                    )
        if self.has("recurring"):
            keep_r = {recurring_fingerprint(r.title, r.recurrence_pattern, r.created_at) for r in self.bundle.recurring}
            rows = [
                r for r in self.db.query(RecurringActionItem).filter(
                    RecurringActionItem.account_id == account_id, RecurringActionItem.is_archived.is_(False)
                )
                if recurring_fingerprint(r.title, r.recurrence_pattern, r.created_at) not in keep_r
            ]
            self.archived["recurring"] = len(rows)
            if rows and not self.dry:
                for r in rows:
                    r.is_archived = True
        if self.has("opportunities"):
            keep_o = {opportunity_key(o.link, o.title) for o in self.bundle.opportunities}
            rows = [
                o for o in self.db.query(Opportunity).filter(Opportunity.account_id == account_id, Opportunity.archived.is_(False))
                if opportunity_key(o.link, o.title) not in keep_o
            ]
            self.archived["opportunities"] = len(rows)
            if rows and not self.dry:
                for o in rows:
                    o.archived = True

    # ---- notes

    def import_notes(self) -> None:
        if not self.has("notes"):
            return
        existing: Dict[str, Note] = {}
        position = 0
        if self.account is not None:
            audit = _audit_note_ids(self.db, self.account.id)
            for n in self.db.query(Note).filter(Note.account_id == self.account.id).order_by(Note.id):
                position = max(position, (n.position or 0) + 1)
                if n.id not in audit:
                    existing.setdefault(note_fingerprint(n.title, n.created_at, n.content), n)
        seen: Dict[str, _NoteSlot] = {}
        want_tags = self.has("tags")
        known_tags: set = set()
        if want_tags:
            known_tags = {row[0] for row in self.db.query(NoteTag.tag_name).distinct()}
        new_tags: set = set()

        for entry in self.bundle.notes:
            if entry.redacted:
                self.redacted += 1
                continue
            fp = note_fingerprint(entry.title, entry.created_at, entry.content)
            if fp in seen:
                slot = seen[fp]
                self.note_slots[entry.ref] = slot
                self._bump(self.skipped, "notes")
                continue
            if fp in existing:
                note = existing[fp]
                slot = _NoteSlot(note=note, is_new=False, db_id=note.id)
                seen[fp] = slot
                self.note_slots[entry.ref] = slot
                self._bump(self.skipped, "notes")
                self._sync_existing_note_children(entry, slot)
                continue
            # a new note
            self._bump(self.created, "notes")
            if entry.is_sensitive:
                self.imported_sensitive_titles.append(entry.title or "(untitled)")
            tag_names = [t.strip() for t in entry.tags if t and t.strip() and t.strip() not in AUDIT_TAGS] if want_tags else []
            for tag in tag_names:
                if tag not in known_tags:
                    new_tags.add(tag)
            if self.dry:
                slot = _NoteSlot(note=None, is_new=True)
                seen[fp] = slot
                self.note_slots[entry.ref] = slot
                self._count_children_of_new_note(entry)
                continue
            note = Note(
                account_id=self.account.id,
                title=entry.title or "(untitled)",
                content=entry.content,
                due_date=_date(entry.due_date),
                position=position,
                meeting_type=entry.meeting_type or "internal",
                is_archived=bool(entry.is_archived),
                is_sensitive=bool(entry.is_sensitive),
                location_city=entry.location_city,
                location_address=entry.location_address,
            )
            created_at, updated_at = _dt(entry.created_at), _dt(entry.updated_at)
            if created_at:
                note.created_at = created_at
            if updated_at or created_at:
                note.updated_at = updated_at or created_at
            position += 1
            self.db.add(note)
            self.db.flush()
            self.new_note_ids.append(note.id)
            slot = _NoteSlot(note=note, is_new=True, db_id=note.id)
            seen[fp] = slot
            self.note_slots[entry.ref] = slot
            for tag in dict.fromkeys(tag_names):
                self.db.add(NoteTag(note_id=note.id, tag_name=tag))
            if self.has("people"):
                for person in self.persons_of(entry):
                    self.db.add(NoteAssignment(note_id=note.id, person_id=person.id))
            if self.has("customers"):
                for ref in dict.fromkeys(entry.customer_refs):
                    customer = self.customer_by_ref.get(ref)
                    if customer is not None and customer not in note.assigned_customers:
                        note.assigned_customers.append(customer)
            self._import_attachments(entry, slot)
            self._import_versions(entry, slot)

        self._point_to_new_images()

        # parents (second step: a parent may come later in the bundle than its child)
        for entry in self.bundle.notes:
            slot = self.note_slots.get(entry.ref)
            if entry.redacted or slot is None or not slot.is_new or not entry.parent_ref or self.dry:
                continue
            parent = self.note_slots.get(entry.parent_ref)
            if parent is not None and parent.db_id and parent.db_id != slot.db_id:
                self.db.query(Note).filter(Note.id == slot.db_id).update(
                    {"parent_note_id": parent.db_id, "updated_at": Note.updated_at}, synchronize_session=False
                )
        if want_tags:
            self.created["tags"] = len(new_tags)
            self.skipped["tags"] = len({t for t in self.bundle.tags if t in known_tags})

    # attachments and versions -------------------------------------------------------------

    def _count_children_of_new_note(self, entry) -> None:
        if self.has("attachments"):
            for a in entry.attachments:
                if a.data_b64 is None:
                    self._warn_attachment_missing(a)
                else:
                    self._bump(self.created, "attachments")
        if self.has("note_versions"):
            self._bump(self.created, "note_versions", len(entry.versions))

    def _warn_attachment_missing(self, attachment) -> None:
        self.warnings.append(
            f"Attachment '{attachment.original_filename or attachment.filename}' is not part of the bundle"
            f"{' (' + attachment.skipped_reason.replace('_', ' ') + ')' if attachment.skipped_reason else ''} and was not imported."
        )

    def _sync_existing_note_children(self, entry, slot: _NoteSlot) -> None:
        """A known note can still gain attachments or versions that an earlier import left out."""
        note = slot.note
        if self.has("attachments") and entry.attachments:
            have = {
                ((i.original_filename or i.filename), i.size_bytes if i.size_bytes is not None else len(i.data or b""))
                for i in self.db.query(NoteImage).filter(
                    or_(NoteImage.note_id == note.id, NoteImage.id.in_(image_refs.image_ids_in(note.content)))  # also one of another note
                )
            }
            fresh = []
            for a in entry.attachments:
                if a.data_b64 is None:
                    self._warn_attachment_missing(a)
                elif ((a.original_filename or a.filename), a.size) in have:
                    self._bump(self.skipped, "attachments")
                else:
                    fresh.append(a)
            if self.dry:
                self._bump(self.created, "attachments", len(fresh))
            elif fresh:
                self._import_attachments(entry, slot, only=fresh)
        if self.has("note_versions") and entry.versions:
            have_v = {
                (v.title or "", v.content or "", _ts(v.created_at) or "")
                for v in self.db.query(NoteVersion).filter(NoteVersion.note_id == note.id)
            }
            fresh_v = [v for v in entry.versions if (v.title or "", v.content or "", _ts(v.created_at) or "") not in have_v]
            self._bump(self.skipped, "note_versions", len(entry.versions) - len(fresh_v))
            if self.dry:
                self._bump(self.created, "note_versions", len(fresh_v))
            elif fresh_v:
                self._import_versions(entry, slot, only=fresh_v)

    def _import_attachments(self, entry, slot: _NoteSlot, only=None) -> None:
        if not self.has("attachments"):
            return
        for a in (entry.attachments if only is None else only):
            if a.data_b64 is None:
                self._warn_attachment_missing(a)
                continue
            try:
                data = base64.b64decode(a.data_b64, validate=True)
            except (binascii.Error, ValueError):
                self.warnings.append(f"Attachment '{a.original_filename or a.filename}' is damaged and was not imported.")
                continue
            with including_deleted_notes(self.db):  # the picture of a deleted note keeps its id
                taken = not a.id or self.db.query(NoteImage.id).filter(NoteImage.id == a.id).first() is not None
            image_id = str(uuid.uuid4()) if taken else a.id
            if a.id and image_id != a.id:
                self.new_image_ids[a.id] = image_id
            image = NoteImage(
                id=image_id,
                note_id=slot.db_id,
                filename=a.filename,
                mime_type=a.mime,
                data=data,
                kind=a.kind,
                size_bytes=len(data),
                vectorize=a.vectorize,
                extracted_text=a.extracted_text,
                extraction_status=a.extraction_status,
                original_filename=a.original_filename,
            )
            created = _dt(a.created_at)
            if created:
                image.created_at = created
            self.db.add(image)
            self.db.flush()
            self._bump(self.created, "attachments")

    def _point_to_new_images(self) -> None:
        """Pictures that got a new id: in the note they came with and in every other note that shows them."""
        if not self.new_image_ids:
            return
        self.db.flush()
        for slot in {s.db_id: s for s in self.note_slots.values() if s.db_id and s.note is not None}.values():
            before = content = slot.note.content or ""
            for old, new in self.new_image_ids.items():
                content = content.replace(f"/api/images/{old}", f"/api/images/{new}")
            if content == before:
                continue
            self.db.query(Note).filter(Note.id == slot.db_id).update(
                {"content": content, "updated_at": Note.updated_at}, synchronize_session=False
            )
            self.db.expire(slot.note, ["content"])

    def _import_versions(self, entry, slot: _NoteSlot, only=None) -> None:
        if not self.has("note_versions"):
            return
        used = {row[0] for row in self.db.query(NoteVersion.version_number).filter(NoteVersion.note_id == slot.db_id)}
        for v in (entry.versions if only is None else only):
            number = v.version_number if v.version_number not in used else (max(used) + 1)
            used.add(number)
            version = NoteVersion(
                note_id=slot.db_id,
                version_number=number,
                title=v.title,
                content=v.content,
                created_by=v.created_by,
                change_summary=v.change_summary,
            )
            created = _dt(v.created_at)
            if created:
                version.created_at = created
            self.db.add(version)
            self._bump(self.created, "note_versions")

    # note links ---------------------------------------------------------------------------

    def import_note_links(self) -> None:
        if not self.has("note_links"):
            return
        skipped_links = 0
        seen: set = set()
        for entry in self.bundle.notes:
            if entry.redacted or not entry.links:
                continue
            source = self.note_slots.get(entry.ref)
            for link in entry.links:
                target = self.note_slots.get(link.target_ref)
                if source is None or target is None or source is target:
                    skipped_links += 1
                    continue
                link_type = link.link_type if link.link_type in {t.value for t in NoteLinkType} else NoteLinkType.RELATED.value
                if source.is_new or target.is_new:
                    exists = False
                else:
                    exists = (
                        self.db.query(NoteLink.id)
                        .filter(NoteLink.source_note_id == source.db_id, NoteLink.target_note_id == target.db_id, NoteLink.link_type == link_type)
                        .first()
                        is not None
                    )
                key = (entry.ref, link.target_ref, link_type)
                if exists or key in seen:
                    self._bump(self.skipped, "note_links")
                    continue
                seen.add(key)
                self._bump(self.created, "note_links")
                if not self.dry:
                    self.db.add(NoteLink(source_note_id=source.db_id, target_note_id=target.db_id, link_type=link_type))
        if skipped_links:
            self.warnings.append(f"{skipped_links} note link(s) were not imported because one of the notes is missing.")

    # recurring, activities, opportunities ---------------------------------------------------

    def import_recurring(self) -> None:
        if not self.has("recurring"):
            return
        existing: Dict[Tuple[str, str, str], RecurringActionItem] = {}
        if self.account is not None:
            for r in self.db.query(RecurringActionItem).filter(RecurringActionItem.account_id == self.account.id).order_by(RecurringActionItem.id):
                existing.setdefault(recurring_fingerprint(r.title, r.recurrence_pattern, r.created_at), r)
        for entry in self.bundle.recurring:
            fp = recurring_fingerprint(entry.title, entry.recurrence_pattern, entry.created_at)
            if fp in existing:
                self._bump(self.skipped, "recurring")
                if entry.ref:
                    self.recurring_slots[entry.ref] = (existing[fp], False)
                continue
            try:
                pattern = RecurrencePattern(str(entry.recurrence_pattern).lower())
            except ValueError:
                self.warnings.append(f"Recurring activity '{entry.title}' has an unknown pattern '{entry.recurrence_pattern}' and was not imported.")
                continue
            self._bump(self.created, "recurring")
            if self.dry:
                existing[fp] = None  # a repeat inside the bundle counts as existing
                if entry.ref:
                    self.recurring_slots[entry.ref] = (None, True)
                continue
            template = RecurringActionItem(
                account_id=self.account.id,
                title=entry.title,
                description=entry.description,
                recurrence_pattern=pattern,
                recurrence_day=entry.recurrence_day,
                is_active=bool(entry.is_active),
                is_archived=bool(entry.is_archived),
                last_generated_date=_date(entry.last_generated_date),
                next_generation_date=_date(entry.next_generation_date) or date.today(),
            )
            created = _dt(entry.created_at)
            if created:
                template.created_at = created
                template.updated_at = created
            self.db.add(template)
            self.db.flush()
            existing[fp] = template
            if entry.ref:
                self.recurring_slots[entry.ref] = (template, True)

    def import_activities(self) -> None:
        if not self.has("activities"):
            return
        existing: Dict[Tuple[str, str, str], ActionItem] = {}
        position = 0
        if self.account is not None:
            for a in self.db.query(ActionItem).filter(ActionItem.account_id == self.account.id).order_by(ActionItem.id):
                position = max(position, (a.position or 0) + 1)
                existing.setdefault(activity_fingerprint(a.title, a.due_date, a.created_at), a)
        for entry in self.bundle.activities:
            fp = activity_fingerprint(entry.title, entry.due_date, entry.created_at)
            if fp in existing:
                self._bump(self.skipped, "activities")
                if entry.ref and existing[fp] is not None:
                    self.activity_slots[entry.ref] = (existing[fp], False)
                continue
            self._bump(self.created, "activities")
            if entry.ref:
                self.activity_slots[entry.ref] = (None, True)
            if self.dry:
                existing[fp] = None
                continue
            try:
                status = ActionItemStatus(str(entry.status).lower())
            except ValueError:
                status = ActionItemStatus.OPEN
            recurring = self.recurring_slots.get(entry.recurring_ref or "")
            item = ActionItem(
                account_id=self.account.id,
                title=entry.title,
                description=entry.description,
                status=status,
                due_date=_date(entry.due_date),
                due_time=_time(entry.due_time),
                due_end_time=_time(entry.due_end_time),
                include_in_calendar=bool(entry.include_in_calendar),
                position=position,
                is_archived=bool(entry.is_archived),
                archived_at=_dt(entry.archived_at),
                archived_by=(entry.archived_by or "user")[:10] if entry.is_archived else None,
                auto_archive_exempt=bool(entry.auto_archive_exempt),
                completed_at=_dt(entry.completed_at),
                parent_recurring_id=recurring[0].id if recurring and recurring[0] is not None else None,
            )
            created = _dt(entry.created_at)
            if created:
                item.created_at = created
                item.updated_at = _dt(entry.updated_at) or created
            position += 1
            self.db.add(item)
            self.db.flush()
            existing[fp] = item
            if entry.ref:
                self.activity_slots[entry.ref] = (item, True)
            if self.has("notes"):
                for ref in dict.fromkeys(entry.note_refs):
                    slot = self.note_slots.get(ref)
                    if slot is not None and slot.db_id:
                        self.db.add(ActionItemNote(action_item_id=item.id, note_id=slot.db_id))
            if self.has("people"):
                for person in self.persons_of(entry):
                    self.db.add(ActionItemPerson(action_item_id=item.id, person_id=person.id))
            if self.has("customers"):
                for ref in dict.fromkeys(entry.customer_refs):
                    customer = self.customer_by_ref.get(ref)
                    if customer is not None and customer not in item.assigned_customers:
                        item.assigned_customers.append(customer)

    def import_opportunities(self) -> None:
        if not self.has("opportunities"):
            return
        existing: Dict[Tuple[str, str], Opportunity] = {}
        position = 0
        if self.account is not None:
            for o in self.db.query(Opportunity).filter(Opportunity.account_id == self.account.id).order_by(Opportunity.id):
                position = max(position, (o.position or 0) + 1)
                existing.setdefault(opportunity_key(o.link, o.title), o)
        for entry in self.bundle.opportunities:
            key = opportunity_key(entry.link, entry.title)
            if key in existing:
                self._bump(self.skipped, "opportunities")
                if entry.ref and existing[key] is not None:
                    self.opportunity_slots[entry.ref] = (existing[key], False)
                continue
            self._bump(self.created, "opportunities")
            if self.dry:
                existing[key] = None
                continue
            extras = normalize_opportunity_extras({
                "stage": entry.stage, "outcome": entry.outcome, "amount": entry.amount,
                "currency": entry.currency, "last_checked": entry.last_checked,
            })
            opp = Opportunity(
                account_id=self.account.id,
                title=entry.title,
                link=entry.link,
                archived=bool(entry.archived),
                stage=extras.get("stage"),
                outcome=extras.get("outcome"),
                amount=extras.get("amount"),
                currency=extras.get("currency"),
                last_checked=_date(extras.get("last_checked")),
                position=position,
            )
            opp_created = _dt(entry.created_at)
            if opp_created:
                opp.created_at = opp_created
                opp.updated_at = _dt(entry.updated_at) or opp_created
            position += 1
            self.db.add(opp)
            self.db.flush()
            existing[key] = opp
            if entry.ref:
                self.opportunity_slots[entry.ref] = (opp, True)
            if self.has("notes"):
                ids = [self.note_slots[r].db_id for r in entry.note_refs if r in self.note_slots and self.note_slots[r].db_id]
                for nid in dict.fromkeys(ids):
                    self.db.add(OpportunityNote(opportunity_id=opp.id, note_id=nid))
            if self.has("activities"):
                ids = [self.activity_slots[r][0].id for r in entry.activity_refs if r in self.activity_slots and self.activity_slots[r][0] is not None]
                for aid in dict.fromkeys(ids):
                    self.db.add(OpportunityActionItem(opportunity_id=opp.id, action_item_id=aid))

    # ---- orchestration

    def execute(self) -> None:
        self.resolve_target()
        if not self.dry and self.blockers:
            raise ImportBlocked(self.blockers)
        if not self.dry:
            self.create_or_update_account()
        self.import_people()
        self.import_customers()
        self.import_clusters()
        self.archive_for_replace()
        self.import_notes()
        self.import_note_links()
        self.import_recurring()
        self.import_activities()
        self.import_opportunities()
        if self.has("tags") and not self.has("notes"):
            self.warnings.append("Tags are stored on notes; select the notes section to import them.")
        if self.redacted:
            self.warnings.append(f"{self.redacted} sensitive note(s) were left out by the sender (placeholders only) and are not imported.")


def _bundle_summary(bundle: AccountBundle) -> Dict[str, Any]:
    return {
        "bundle_id": bundle.bundle_id,
        "schema_version": bundle.schema_version,
        "exported_at": bundle.exported_at,
        "source": bundle.source.model_dump(),
        "account_name": bundle.account.name,
        "sections": list(bundle.sections),
        "contains_sensitive": bundle.contains_sensitive,
    }


def _totals(bundle: AccountBundle) -> Dict[str, int]:
    notes = [n for n in bundle.notes if not n.redacted]
    return {
        "people": len(bundle.people),
        "customers": len(bundle.customers),
        "notes": len(bundle.notes),
        "attachments": sum(len(n.attachments) for n in notes),
        "note_versions": sum(len(n.versions) for n in notes),
        "note_links": sum(len(n.links) for n in notes),
        "activities": len(bundle.activities),
        "recurring": len(bundle.recurring),
        "opportunities": len(bundle.opportunities),
        "tags": len(bundle.tags),
        "clusters": len(bundle.clusters),
    }


def preview_import(db: Session, bundle: Dict[str, Any], options: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Dry run: what an import with these options would do. Writes nothing.

    A bundle that cannot be read comes back as a result with ``blockers`` and no sections.
    """
    try:
        parsed = parse_bundle(bundle)
        opts = _default_options(parsed, options)
    except (BundleFormatError, AccountExportError) as exc:
        return {
            "bundle": None,
            "target": {"mode": (options or {}).get("mode") or "merge", "account_id": None, "account_name": None},
            "sections": {},
            "people": [],
            "customers": [],
            "warnings": [],
            "blockers": [str(exc)],
        }
    run = _Run(db, parsed, opts, dry=True)
    run.execute()
    prior = run.prior_imports()
    summary = _bundle_summary(parsed)
    summary["already_imported"] = prior
    if prior:
        run.warnings.append(
            f"This bundle was already imported {len(prior)} time(s), last on {prior[0]['imported_at']}. "
            "Merge and replace skip what is already there."
        )
        if run.mode == "new" and not opts["allow_reimport"]:
            run.blockers.append("This bundle was imported before. Importing it again as a new account needs allow_reimport.")
    totals = _totals(parsed)
    sections = {}
    for name in run.sections:
        sections[name] = {
            "total": totals[name],
            "new": run.created.get(name, 0),
            "existing": run.skipped.get(name, 0),
            "redacted": run.redacted if name == "notes" else 0,
        }
    return {
        "bundle": summary,
        "target": {
            "mode": run.mode,
            "account_id": run.account.id if run.account is not None else None,
            "account_name": run.target_name,
        },
        "sections": sections,
        "people": run.people_report,
        "customers": run.customers_report,
        "warnings": run.warnings,
        "blockers": run.blockers,
    }


def _audit_text(run: _Run, import_date: str, counts: Dict[str, Any]) -> str:
    bundle = run.bundle
    source = bundle.source
    mode_text = {
        "merge": "merge (added to the existing account, nothing overwritten)",
        "replace": "replace (existing items that are not in the bundle were archived, nothing deleted)",
        "new": "new account",
    }[run.mode]
    lines = [
        f"This account received data from an account bundle on {import_date}.",
        "",
        f"- Mode: {mode_text}",
        f"- Account in the bundle: {bundle.account.name}",
        f"- Source: Bublex {source.app_version or '?'}"
        + (f" (commit {source.git_commit})" if source.git_commit else "")
        + (f", instance {source.instance}" if source.instance else ""),
        f"- Exported at: {bundle.exported_at or 'unknown'}",
        f"- Bundle id: {bundle.bundle_id}",
        f"- Sections: {', '.join(run.sections) or 'none'}",
    ]

    def summarise(title: str, values: Dict[str, int]) -> None:
        parts = [f"{n} {name.replace('_', ' ')}" for name, n in values.items() if n]
        lines.append(f"- {title}: {', '.join(parts) if parts else 'nothing'}")

    summarise("Created", counts["created"])
    summarise("Already present (skipped)", counts["skipped_existing"])
    if run.mode == "replace":
        summarise("Archived by replace", counts["archived_by_replace"])
    if run.redacted:
        lines.append(f"- Sensitive notes left out by the sender: {run.redacted}")
    if run.imported_sensitive_titles:
        lines.append(f"- Sensitive notes imported: {len(run.imported_sensitive_titles)} (titles: {', '.join(run.imported_sensitive_titles)})")
    if run.warnings:
        lines.append("")
        lines.append("Remarks:")
        lines.extend(f"- {w}" for w in run.warnings)
    lines.append("")
    lines.append("This note is the audit record of the import and cannot be deleted.")
    return "\n".join(lines)


def _queue_reindex(db: Session, note_ids: List[int]) -> int:
    """Mark the notes ``pending`` and queue them for background indexing. Never raises."""
    if not note_ids:
        return 0
    try:
        from app.services.embedding_queue import embedding_queue, mark_pending

        mark_pending(db, note_ids)
        embedding_queue.enqueue(note_ids)
        return len(note_ids)
    except Exception as exc:  # noqa: BLE001 - indexing must not undo a finished import
        logger.warning("Account import: could not queue %s note(s) for indexing: %s", len(note_ids), exc)
        return 0


def _finish_import(db: Session, run: _Run) -> Tuple[Dict[str, Any], List[int]]:
    """Write the audit note and the ``account_imports`` row (no commit). Returns the result and the notes to index."""
    import_date = date.today().isoformat()
    counts = {
        "created": dict(run.created),
        "skipped_existing": dict(run.skipped),
        "archived_by_replace": dict(run.archived),
    }
    # the audit note: first in the account's list, tagged so that it cannot be deleted
    db.execute(text("UPDATE notes SET position = position + 1 WHERE account_id = :a"), {"a": run.account.id})
    audit = Note(
        account_id=run.account.id,
        title=f"Account import {import_date}",
        content=_audit_text(run, import_date, counts),
        position=0,
        meeting_type="internal",
    )
    db.add(audit)
    db.flush()
    db.add(NoteTag(note_id=audit.id, tag_name=AUDIT_TAG))
    record = AccountImport(
        bundle_id=run.bundle.bundle_id,
        account_id=run.account.id,
        mode=run.mode,
        source_json=json.dumps({
            "account_name": run.bundle.account.name,
            "exported_at": run.bundle.exported_at,
            "schema_version": run.bundle.schema_version,
            "source": run.bundle.source.model_dump(),
            "sections": run.sections,
        }),
        counts_json=json.dumps(counts),
        audit_note_id=audit.id,
    )
    db.add(record)
    db.flush()
    result = {
        "import_id": record.id,
        "account_id": run.account.id,
        "account_name": run.account.name,
        "mode": run.mode,
        "created": counts["created"],
        "skipped_existing": counts["skipped_existing"],
        "archived_by_replace": counts["archived_by_replace"],
        "redacted": {"notes": run.redacted},
        "warnings": run.warnings,
        "audit_note_id": audit.id,
    }
    return result, run.new_note_ids + [audit.id]


@as_source("import")
def import_bundle(db: Session, bundle: Dict[str, Any], options: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Import a bundle into the database of ``db`` (one transaction; nothing is written on failure).

    Raises ``BundleFormatError`` (unreadable bundle), ``AccountExportError`` (bad options) or
    ``ImportBlocked`` (for example a missing target account, or a re-import in mode ``new``
    without ``allow_reimport``).
    """
    parsed = parse_bundle(bundle)
    opts = _default_options(parsed, options)
    run = _Run(db, parsed, opts, dry=False)
    if run.mode == "new" and not opts["allow_reimport"]:
        if db.query(AccountImport.id).filter(AccountImport.bundle_id == parsed.bundle_id).first() is not None:
            raise ImportBlocked(["This bundle was imported before. Importing it again as a new account needs allow_reimport."])
    try:
        run.execute()
        result, queue_ids = _finish_import(db, run)
        db.commit()
    except Exception:
        db.rollback()
        raise
    result["reindex_queued"] = _queue_reindex(db, queue_ids)
    return result
