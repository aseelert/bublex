"""
Account export and import: files, encryption and options (#113)
================================================================

The glue between the bundle service (``app/services/account_export_service.py``: what is in a
bundle, how it is matched and imported) and the two front doors, the REST API
(``app/api/account_export.py``) and the MCP tools (``app/api/mcp_manage.py``). It owns everything
about the *file*: names, serialising, the optional ``SYNACENC`` encryption, recognising what an
uploaded file is, and the options the import endpoints accept. It does not know what a note is.

Rules enforced here, for every caller:

* ``include_sensitive`` without encryption is refused (``ExportRefused``), whatever the UI does.
* The passphrase is only passed to ``backup_crypto``; it is never stored, logged, put into an
  exception message or returned.
* An uploaded file is recognised by its first bytes: ``SYNACENC`` (encrypted bundle), plain JSON
  (bundle), ``SYNBKENC`` / ``SQLite format 3`` (database backups, refused) or anything else (refused).
"""
from __future__ import annotations

import json
import logging
import os
import re
import unicodedata
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from app import backup_crypto
from app.schemas.share import SHARE_KIND
from app.backup_crypto import BackupError

logger = logging.getLogger(__name__)

SECTIONS = (
    "people", "customers", "notes", "attachments", "note_versions", "note_links",
    "activities", "recurring", "opportunities", "tags", "clusters",
)
NEEDS_NOTES = ("attachments", "note_versions", "note_links")
MODES = ("merge", "replace", "new")
PEOPLE_POLICIES = ("match_or_create", "match_only")
CUSTOMER_POLICIES = ("match_or_create", "match_only", "skip")

EXTENSION = ".bublex-account"
ENCRYPTED_EXTENSION = ".bublex-account.enc"
# Files written before the rename (Synaptik): still accepted on import.
LEGACY_EXTENSION = ".synaptik-account"
LEGACY_ENCRYPTED_EXTENSION = ".synaptik-account.enc"
# Groups, accounts, people and contacts for a colleague (services/share_transport.py)
SHARE_EXTENSION = ".bublex-share"
ENCRYPTED_SHARE_EXTENSION = ".bublex-share.enc"
FILE_EXTENSIONS = (EXTENSION, ENCRYPTED_EXTENSION, LEGACY_EXTENSION, LEGACY_ENCRYPTED_EXTENSION, SHARE_EXTENSION, ENCRYPTED_SHARE_EXTENSION)
EXPORT_FOLDER = "account-exports"
MIN_PASSPHRASE_LENGTH = backup_crypto.MIN_BUNDLE_PASSPHRASE_LENGTH
DEFAULT_MAX_ATTACHMENT_MB = 25
MAX_ATTACHMENT_MB = 200
SQLITE_MAGIC = b"SQLite format 3\x00"


class ExportRefused(ValueError):
    """The request breaks a rule (sensitive without encryption, passphrase too short, ...). HTTP 400."""


class BundleRejected(ValueError):
    """The uploaded file is not a usable bundle (wrong kind of file, wrong passphrase, damaged). HTTP 400."""


class BundleTooNew(ValueError):
    """The bundle was written by a newer Bublex than this one understands. HTTP 422."""


class OptionsInvalid(ValueError):
    """The import options are not valid. HTTP 422."""


class ImportBlocked(ValueError):
    """The preview reported blockers, so nothing is imported. HTTP 422."""

    def __init__(self, blockers: List[Any], preview: Dict[str, Any]):
        super().__init__("; ".join(str(b) for b in blockers))
        self.blockers = blockers
        self.preview = preview


def service():
    """The bundle service, imported late so this module (and the API) load without it."""
    from app.services import account_export_service

    return account_export_service


# ------------------------------------------------------------------------------ naming

def slugify(name: str) -> str:
    text = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode("ascii")
    text = re.sub(r"[^A-Za-z0-9]+", "-", text).strip("-").lower()
    return text[:60].strip("-") or "account"


def export_filename(account_name: str, encrypted: bool, today: Optional[date] = None) -> str:
    stamp = (today or date.today()).isoformat()
    return f"{slugify(account_name)}_{stamp}{ENCRYPTED_EXTENSION if encrypted else EXTENSION}"


# ------------------------------------------------------------------------------ export

def parse_sections(value: Any) -> List[str]:
    """Sections from a comma separated string or a list; empty or ``all`` = every section."""
    if value is None or value == "" or value == "all":
        return list(SECTIONS)
    items = value.split(",") if isinstance(value, str) else list(value)
    result: List[str] = []
    for item in items:
        name = str(item).strip().lower()
        if not name:
            continue
        if name == "all":
            return list(SECTIONS)
        if name not in SECTIONS:
            raise ExportRefused(f"Unknown section '{name}'. Allowed: {', '.join(SECTIONS)}")
        if name not in result:
            result.append(name)
    missing = [s for s in NEEDS_NOTES if s in result and "notes" not in result]
    if missing:
        raise ExportRefused(f"Section(s) {', '.join(missing)} need the section 'notes'")
    return result or list(SECTIONS)


def check_export_request(include_sensitive: bool, encrypt: bool, passphrase: Optional[str], max_attachment_mb: int) -> None:
    """The hard rules of an export. Messages never contain the passphrase."""
    if include_sensitive and not encrypt:
        raise ExportRefused("Sensitive notes can only be exported encrypted: set encrypt=true and give a passphrase.")
    if encrypt:
        if not passphrase:
            raise ExportRefused("A passphrase is required for an encrypted export.")
        try:
            backup_crypto.validate_bundle_passphrase(passphrase)
        except BackupError as exc:
            raise ExportRefused(str(exc)) from None
    elif passphrase:
        raise ExportRefused("A passphrase was given but encrypt is not true.")
    if not 1 <= int(max_attachment_mb) <= MAX_ATTACHMENT_MB:
        raise ExportRefused(f"max_attachment_mb must be between 1 and {MAX_ATTACHMENT_MB}")


def serialise(bundle: Dict[str, Any], passphrase: Optional[str] = None) -> bytes:
    """The bundle as file bytes: JSON, or the SYNACENC container when a passphrase is given."""
    raw = json.dumps(bundle, ensure_ascii=False, separators=(",", ":"), default=str).encode("utf-8")
    return backup_crypto.encrypt_bytes(raw, passphrase) if passphrase else raw


def build_export(
    db: Any,
    account_id: int,
    sections: List[str],
    include_sensitive: bool = False,
    encrypt: bool = False,
    passphrase: Optional[str] = None,
    include_attachments: bool = True,
    max_attachment_mb: int = DEFAULT_MAX_ATTACHMENT_MB,
) -> Tuple[Dict[str, Any], bytes]:
    """Validate, ask the service for the bundle and return ``(bundle, file bytes)``."""
    check_export_request(include_sensitive, encrypt, passphrase, max_attachment_mb)
    bundle = service().export_account(
        db,
        account_id,
        sections,
        include_sensitive=include_sensitive,
        encrypted=encrypt,
        include_attachments=include_attachments,
        max_attachment_mb=max_attachment_mb,
    )
    return bundle, serialise(bundle, passphrase if encrypt else None)


def bundle_counts(bundle: Dict[str, Any], sections: Optional[List[str]] = None) -> Dict[str, int]:
    """Number of items per requested section; never any content."""
    wanted = set(sections) if sections else set(SECTIONS)
    return {key: len(value) for key, value in bundle.items() if key in wanted and isinstance(value, (list, dict))}


# ------------------------------------------------------------------------------ import

def supported_schema_version() -> Optional[int]:
    """The newest schema_version the service understands, if it exposes it (else the service decides)."""
    svc = service()
    for name in ("SCHEMA_VERSION", "CURRENT_SCHEMA_VERSION", "BUNDLE_SCHEMA_VERSION"):
        value = getattr(svc, name, None)
        if isinstance(value, int) and not isinstance(value, bool):
            return value
    return None


def decode_file(data: bytes, passphrase: Optional[str], what: str = "an account export") -> Dict[str, Any]:
    """File bytes (plain or encrypted JSON) -> dict. Raises ``BundleRejected``; messages never quote the passphrase."""
    head = data[:16]
    if backup_crypto.has_backup_magic(head):
        raise BundleRejected(f"This is an encrypted database backup, not {what}.")
    if head.startswith(SQLITE_MAGIC):
        raise BundleRejected(f"This is a database file, not {what}.")
    if backup_crypto.has_bundle_magic(head):
        if not passphrase:
            raise BundleRejected("This file is encrypted: a passphrase is required.")
        try:
            data = backup_crypto.decrypt_bytes(data, passphrase)
        except BackupError as exc:
            raise BundleRejected(str(exc)) from None
    try:
        content = json.loads(data.decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError):
        content = None
    if not isinstance(content, dict):
        raise BundleRejected(f"This file is not {what}.")
    return content


def decode_bundle(data: bytes, passphrase: Optional[str]) -> Dict[str, Any]:
    """File bytes -> account bundle. Raises ``BundleRejected`` / ``BundleTooNew``."""
    bundle = decode_file(data, passphrase)
    if bundle.get("kind") == SHARE_KIND:
        raise BundleRejected("This is a share file with groups, accounts or people. Import it under Settings, Import / Export, \"Share with a colleague\".")
    if "schema_version" not in bundle or "account" not in bundle:
        raise BundleRejected("This file is not a Bublex account export (no schema_version or account).")
    version = bundle.get("schema_version")
    if not isinstance(version, int) or isinstance(version, bool) or version < 1:
        raise BundleRejected("This account export has an invalid schema_version.")
    current = supported_schema_version()
    if current is not None and version > current:
        raise BundleTooNew(
            f"This account export uses schema version {version}, but this Bublex understands up to {current}. "
            "Update Bublex on this computer and try again."
        )
    return bundle


def parse_options(raw: Any, bundle: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Import options from a JSON string / dict / None, with defaults filled in. Raises ``OptionsInvalid``."""
    if raw in (None, ""):
        data: Dict[str, Any] = {}
    elif isinstance(raw, dict):
        data = dict(raw)
    else:
        try:
            data = json.loads(raw)
        except ValueError:
            raise OptionsInvalid("options must be a JSON object") from None
    if not isinstance(data, dict):
        raise OptionsInvalid("options must be a JSON object")
    unknown = sorted(set(data) - {"mode", "sections", "target_account_id", "people", "customers", "allow_reimport"})
    if unknown:
        raise OptionsInvalid(f"Unknown option(s): {', '.join(unknown)}")
    mode = data.get("mode") or "merge"
    if mode not in MODES:
        raise OptionsInvalid(f"mode must be one of {', '.join(MODES)}")
    people = data.get("people") or "match_or_create"
    if people not in PEOPLE_POLICIES:
        raise OptionsInvalid(f"people must be one of {', '.join(PEOPLE_POLICIES)}")
    customers = data.get("customers") or "match_or_create"
    if customers not in CUSTOMER_POLICIES:
        raise OptionsInvalid(f"customers must be one of {', '.join(CUSTOMER_POLICIES)}")
    target = data.get("target_account_id")
    if target is not None and (not isinstance(target, int) or isinstance(target, bool) or target < 1):
        raise OptionsInvalid("target_account_id must be a positive integer")
    reimport = data.get("allow_reimport", False)
    if not isinstance(reimport, bool):
        raise OptionsInvalid("allow_reimport must be true or false")
    raw_sections = data.get("sections")
    if raw_sections is None and bundle is not None:
        raw_sections = bundle.get("sections")
    try:
        sections = parse_sections(raw_sections)
    except ExportRefused as exc:
        raise OptionsInvalid(str(exc)) from None
    return {
        "mode": mode,
        "sections": sections,
        "target_account_id": target,
        "people": people,
        "customers": customers,
        "allow_reimport": reimport,
    }


def run_preview(db: Any, bundle: Dict[str, Any], options: Dict[str, Any]) -> Dict[str, Any]:
    return service().preview_import(db, bundle, options)


def run_import(db: Any, bundle: Dict[str, Any], options: Dict[str, Any]) -> Dict[str, Any]:
    """Preview first (blockers stop the import), then import. Raises ``ImportBlocked``."""
    preview = run_preview(db, bundle, options)
    blockers = preview.get("blockers") or []
    if blockers:
        raise ImportBlocked(blockers, preview)
    result = service().import_bundle(db, bundle, options)
    logger.info(
        "Account import %s: account %s, mode %s, created %s",
        result.get("import_id"), result.get("account_id"), result.get("mode"), result.get("created"),
    )
    return result


# ------------------------------------------------------------------------------ export folder (MCP)

def export_folder(db: Any) -> str:
    """``<backup directory>/account-exports``, created with owner-only permissions."""
    from app.api.backup_settings import _backup_context

    _, backup_dir, _ = _backup_context(db)
    folder = os.path.join(backup_dir, EXPORT_FOLDER)
    os.makedirs(folder, mode=0o700, exist_ok=True)
    return folder


def unique_path(folder: str, filename: str) -> str:
    """``folder/filename``, or with ``-2``, ``-3`` ... before the extension when it already exists."""
    path = os.path.join(folder, filename)
    if not os.path.exists(path):
        return path
    known = next((ext for ext in (LEGACY_EXTENSION, SHARE_EXTENSION, EXTENSION) if ext in filename), os.path.splitext(filename)[1])
    cut = filename.index(known) if known else len(filename)
    stem, ext = filename[:cut], filename[cut:]
    n = 2
    while os.path.exists(os.path.join(folder, f"{stem}-{n}{ext}")):
        n += 1
    return os.path.join(folder, f"{stem}-{n}{ext}")


def write_private(path: str, data: bytes) -> None:
    """Create a new file readable by the owner only; never overwrites."""
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as handle:
        handle.write(data)


def resolve_export_file(folder: str, name: str) -> str:
    """A file name (or path) that must be inside ``folder``; symlinks and ``..`` cannot escape it."""
    if not name or "\x00" in name:
        raise BundleRejected("file_path is empty")
    candidate = name if os.path.isabs(name) else os.path.join(folder, name)
    real = os.path.realpath(candidate)
    root = os.path.realpath(folder)
    if real == root or os.path.commonpath([real, root]) != root:
        raise BundleRejected(f"file_path must be a file inside the account-exports folder ({root})")
    if not os.path.isfile(real):
        raise BundleRejected(f"No such file in the account-exports folder: {os.path.basename(real)}")
    if not real.endswith(FILE_EXTENSIONS):
        raise BundleRejected(f"Only {EXTENSION} and {SHARE_EXTENSION} files, plain or encrypted (.enc), and the older {LEGACY_EXTENSION} can be imported this way")
    return real
