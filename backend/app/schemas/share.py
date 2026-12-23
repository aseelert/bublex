"""
Share file format (``.bublex-share``, schema_version 1)
=======================================================

A portable file with groups (clusters), accounts, people and customer contacts, so a colleague does not have to
type them in again. Database ids never appear in the file: every record has a ``ref`` that only means something
inside this file (``g1`` group, ``a1`` account, ``p1`` person, ``c1`` customer contact), and links are refs. Two
people with the same name therefore stay two people.

Top level::

    kind            "bublex-share"
    schema_version  1 (a newer version is refused)
    bundle_id, exported_at, source   as in an account bundle
    full            false: directory only, no notes or activities. true: ``content`` holds everything of the accounts
    groups / roles / accounts / people / customers
    content         only when full: per account the account bundle (schemas/account_export.py) without its own people
                    and contacts, plus the LinkedIn contacts and messages
    cross_links     only when full: links between notes, activities and opportunities of two different accounts

A link to a record that is not in the file is left out by the export and counted in ``export_warnings``.

Related Files:
    - app/services/share_service.py: builds, matches and imports share files
"""
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.account_export import AccountBundle, BundleFormatError, BundleSource

SHARE_KIND = "bublex-share"
SHARE_SCHEMA_VERSION = 1


class _Entry(BaseModel):
    model_config = ConfigDict(extra="ignore")


class _Named(_Entry):
    ref: str = Field(min_length=1, max_length=40)
    name: str
    archived_at: Optional[str] = None
    created_at: Optional[str] = None  # only in a full file

    @field_validator("name")
    @classmethod
    def _not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("name is empty")
        return value.strip()


class ShareGroup(_Named):
    description: Optional[str] = None


class ShareRole(_Entry):
    name: str
    description: Optional[str] = None
    color: Optional[str] = None
    icon_name: Optional[str] = None


class ShareHealth(_Entry):
    health_cadence_days: Optional[int] = None
    health_snooze_until: Optional[str] = None
    health_override_level: Optional[Literal["good", "watch", "risk"]] = None
    health_override_until: Optional[str] = None
    health_note: Optional[str] = None


class ShareAccount(_Named):
    color: Optional[str] = None
    icon_name: Optional[str] = None
    icon_color: Optional[str] = None
    location_city: Optional[str] = None
    location_address: Optional[str] = None
    regional_zuordnung: Optional[str] = None
    is_personal: bool = False
    groups: List[str] = Field(default_factory=list)
    # only in a full file
    health: Optional[ShareHealth] = None
    opportunity_links: List[str] = Field(default_factory=list)


class _Contact(_Named):
    title: Optional[str] = None
    email: Optional[str] = None
    phone: Optional[str] = None
    address: Optional[str] = None
    accounts: List[str] = Field(default_factory=list)


class SharePerson(_Contact):
    role: Optional[str] = None
    show_in_main_filter: bool = False  # only in a full file: it is a setting of the sender's own filter bar


class ShareCustomer(_Contact):
    pass


class ShareLinkedInContact(_Entry):
    ref: str
    name: str
    title: Optional[str] = None
    linkedin_url: Optional[str] = None
    customer_ref: Optional[str] = None
    status: Optional[Literal["sent", "accepted", "responded", "ghosted"]] = None
    notes: Optional[str] = None
    info: Optional[str] = None
    info_tldr: Optional[str] = None
    info_updated_at: Optional[str] = None
    status_changed_at: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class ShareLinkedInMessage(_Entry):
    contact_ref: Optional[str] = None
    recipient_name: Optional[str] = None
    message: str
    prompt_name: Optional[str] = None
    template_names: Optional[str] = None
    product_names: Optional[str] = None
    llm_model_used: Optional[str] = None
    created_at: Optional[str] = None
    updated_at: Optional[str] = None


class ShareContent(_Entry):
    account: str
    bundle: AccountBundle
    linkedin_contacts: List[ShareLinkedInContact] = Field(default_factory=list)
    linkedin_messages: List[ShareLinkedInMessage] = Field(default_factory=list)


class ShareCrossLink(_Entry):
    kind: Literal["note_link", "parent_note", "activity_note", "opportunity_note", "opportunity_activity"]
    from_account: str
    from_ref: str
    to_account: str
    to_ref: str
    link_type: Optional[str] = None


class ShareFile(_Entry):
    kind: Literal["bublex-share"]
    schema_version: int
    bundle_id: str
    exported_at: Optional[str] = None
    source: BundleSource = Field(default_factory=BundleSource)
    full: bool = False
    contains_sensitive: bool = False
    export_warnings: List[str] = Field(default_factory=list)
    groups: List[ShareGroup] = Field(default_factory=list)
    roles: List[ShareRole] = Field(default_factory=list)
    accounts: List[ShareAccount] = Field(default_factory=list)
    people: List[SharePerson] = Field(default_factory=list)
    customers: List[ShareCustomer] = Field(default_factory=list)
    content: List[ShareContent] = Field(default_factory=list)
    cross_links: List[ShareCrossLink] = Field(default_factory=list)


def parse_share(raw: Dict[str, Any]) -> ShareFile:
    """Validate a share file (``BundleFormatError`` with a readable reason, never with content of the file)."""
    version = raw.get("schema_version") if isinstance(raw, dict) else None
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        raise BundleFormatError("This is not a Bublex share file: schema_version is missing.")
    if version > SHARE_SCHEMA_VERSION:
        raise BundleFormatError(
            f"This share file uses format version {version}, newer than the version {SHARE_SCHEMA_VERSION} this app "
            "understands. Update Bublex on this computer and try again."
        )
    try:
        share = ShareFile.model_validate(raw)
    except Exception as exc:  # pydantic.ValidationError
        errors = getattr(exc, "errors", None)
        where = ", ".join(".".join(str(p) for p in e.get("loc", ())) for e in errors()[:5]) if errors else ""
        raise BundleFormatError(f"The share file is damaged or incomplete ({where or 'invalid structure'}).") from None
    refs = [r.ref for r in (*share.groups, *share.accounts, *share.people, *share.customers)]
    if len(refs) != len(set(refs)):
        raise BundleFormatError("The share file is damaged: a ref is used twice.")
    return share
