"""
Account bundle format (schema_version 1)
========================================

The portable file format of a per-account export ("account handover bundle", issue #113). It is
decoupled from the ORM on purpose: ids of the source database never appear in a bundle, rows
refer to each other through ``ref`` strings that are only meaningful inside one bundle
("n1" = a note, "c1" = a customer contact, "a1" = an activity, "r1" = a recurring template,
"o1" = an opportunity). People are referenced by name, tags and clusters are plain names.

Top level::

    schema_version  1 (an importer refuses a newer version, see ``check_schema_version``)
    bundle_id       uuid4, the same for every import of this file (audit and "already imported")
    exported_at     UTC ISO timestamp
    source          {app_version, git_commit, instance}   (no hostname, no user)
    sections        which parts were exported, e.g. ["people", "notes", "activities"]
    contains_sensitive  true when sensitive notes are included (only possible in an encrypted bundle)
    export_warnings human-readable remarks of the export (skipped attachments, omitted links, ...)
    account         name, color, icon_name, icon_color, location_*, regional_zuordnung, is_personal, clusters
    people / customers / clusters / tags / notes / activities / recurring / opportunities

Sections: people, customers, notes, attachments, note_versions, note_links, activities,
recurring, opportunities, tags, clusters. ``attachments``, ``note_versions`` and ``note_links``
need ``notes``. A sensitive note that was left out is a placeholder
``{"ref": "n7", "redacted": true, "is_sensitive": true}``: no title, no content, nothing else.

Extra keys are ignored when reading, so a later minor version can add fields without breaking an
older importer; a different ``schema_version`` is the way to signal an incompatible change.

Related Files:
    - app/services/account_export_service.py: builds and imports bundles
    - app/models/account_import.py: audit rows of imported bundles
"""
from typing import Any, Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field

SCHEMA_VERSION = 1

# Selectable sections of a bundle / an import, in the order they are written.
SECTIONS = (
    "people",
    "customers",
    "notes",
    "attachments",
    "note_versions",
    "note_links",
    "activities",
    "recurring",
    "opportunities",
    "tags",
    "clusters",
)
NOTE_DEPENDENT_SECTIONS = ("attachments", "note_versions", "note_links")


class _Entry(BaseModel):
    model_config = ConfigDict(extra="ignore")


class BundleSource(_Entry):
    app_version: Optional[str] = None
    git_commit: Optional[str] = None
    instance: Optional[str] = None


class BundleAccount(_Entry):
    name: str
    color: Optional[str] = None
    icon_name: Optional[str] = None
    icon_color: Optional[str] = None
    location_city: Optional[str] = None
    location_address: Optional[str] = None
    regional_zuordnung: Optional[str] = None
    is_personal: bool = False
    created_at: Optional[str] = None


class BundlePerson(_Entry):
    name: str
    role: Optional[str] = None
    on_account: bool = True  # assigned to the account (false: only referenced by a note or activity)


class BundleCustomer(_Entry):
    ref: Optional[str] = None
    name: str
    title: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    on_account: bool = True


class BundleVersion(_Entry):
    version_number: int
    title: str
    content: Optional[str] = None
    created_by: Optional[str] = None
    created_at: Optional[str] = None
    change_summary: Optional[str] = None


class BundleLink(_Entry):
    target_ref: str
    link_type: str = "related"


class BundleAttachment(_Entry):
    id: Optional[str] = None  # id inside the source database; notes reference /api/images/<id>
    filename: str
    mime: str = "application/octet-stream"
    size: int = 0
    kind: Optional[str] = None  # image | file
    original_filename: Optional[str] = None
    vectorize: Optional[bool] = None
    extracted_text: Optional[str] = None
    extraction_status: Optional[str] = None
    created_at: Optional[str] = None
    data_b64: Optional[str] = None  # None: left out (see skipped_reason)
    skipped_reason: Optional[str] = None


class BundleNote(_Entry):
    ref: str
    redacted: bool = False
    is_sensitive: bool = False
    title: Optional[str] = None
    content: Optional[str] = None
    meeting_type: str = "internal"
    due_date: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    is_archived: bool = False
    tags: List[str] = Field(default_factory=list)
    person_names: List[str] = Field(default_factory=list)
    person_refs: List[str] = Field(default_factory=list)  # only inside a share file (schemas/share.py)
    customer_refs: List[str] = Field(default_factory=list)
    parent_ref: Optional[str] = None
    location_city: Optional[str] = None
    location_address: Optional[str] = None
    versions: List[BundleVersion] = Field(default_factory=list)
    links: List[BundleLink] = Field(default_factory=list)
    attachments: List[BundleAttachment] = Field(default_factory=list)


class BundleActivity(_Entry):
    ref: Optional[str] = None
    title: str
    description: Optional[str] = None
    status: str = "open"
    due_date: Optional[str] = None
    due_time: Optional[str] = None
    due_end_time: Optional[str] = None
    include_in_calendar: bool = True
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    completed_at: Optional[str] = None
    is_archived: bool = False
    archived_at: Optional[str] = None
    archived_by: Optional[str] = None
    auto_archive_exempt: bool = False
    person_names: List[str] = Field(default_factory=list)
    person_refs: List[str] = Field(default_factory=list)  # only inside a share file (schemas/share.py)
    note_refs: List[str] = Field(default_factory=list)
    customer_refs: List[str] = Field(default_factory=list)
    recurring_ref: Optional[str] = None


class BundleRecurring(_Entry):
    ref: Optional[str] = None
    title: str
    description: Optional[str] = None
    recurrence_pattern: str
    recurrence_day: Optional[int] = None
    is_active: bool = True
    is_archived: bool = False
    last_generated_date: Optional[str] = None
    next_generation_date: Optional[str] = None
    created_at: Optional[str] = None


class BundleOpportunity(_Entry):
    ref: Optional[str] = None
    title: str
    link: str
    stage: Optional[str] = None
    outcome: Optional[str] = None
    amount: Optional[float] = None
    currency: Optional[str] = None
    last_checked: Optional[str] = None
    archived: bool = False
    created_at: Optional[str] = None
    updated_at: Optional[str] = None
    note_refs: List[str] = Field(default_factory=list)
    activity_refs: List[str] = Field(default_factory=list)


class AccountBundle(_Entry):
    schema_version: int
    bundle_id: str
    exported_at: Optional[str] = None
    source: BundleSource = Field(default_factory=BundleSource)
    sections: List[str] = Field(default_factory=list)
    contains_sensitive: bool = False
    export_warnings: List[str] = Field(default_factory=list)
    account: BundleAccount
    clusters: List[str] = Field(default_factory=list)
    tags: List[str] = Field(default_factory=list)
    people: List[BundlePerson] = Field(default_factory=list)
    customers: List[BundleCustomer] = Field(default_factory=list)
    notes: List[BundleNote] = Field(default_factory=list)
    activities: List[BundleActivity] = Field(default_factory=list)
    recurring: List[BundleRecurring] = Field(default_factory=list)
    opportunities: List[BundleOpportunity] = Field(default_factory=list)


class BundleFormatError(ValueError):
    """The bundle cannot be read: not a bundle, damaged, or a schema_version this app does not know."""


def check_schema_version(raw: Any) -> int:
    """Return the bundle's schema_version or raise ``BundleFormatError`` with a user-facing reason."""
    if not isinstance(raw, dict):
        raise BundleFormatError("This is not an account bundle (expected a JSON object).")
    version = raw.get("schema_version")
    if isinstance(version, bool) or not isinstance(version, int):
        raise BundleFormatError("This is not an account bundle: schema_version is missing.")
    if version > SCHEMA_VERSION:
        raise BundleFormatError(
            f"This bundle uses format version {version}, newer than the version {SCHEMA_VERSION} "
            "this app understands. Update Bublex on the receiving side and try again."
        )
    if version < 1:
        raise BundleFormatError(f"Unsupported bundle format version {version}.")
    return version


def parse_bundle(raw: Dict[str, Any]) -> AccountBundle:
    """Validate a bundle dict (``BundleFormatError`` on any problem)."""
    check_schema_version(raw)
    try:
        return AccountBundle.model_validate(raw)
    except Exception as exc:  # pydantic.ValidationError: keep the message short and free of content
        errors = getattr(exc, "errors", None)
        where = ", ".join(".".join(str(p) for p in e.get("loc", ())) for e in errors()[:5]) if errors else ""
        raise BundleFormatError(f"The bundle is damaged or incomplete ({where or 'invalid structure'}).") from exc
