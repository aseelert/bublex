"""
Share files: requests, options and file bytes
=============================================

Between ``share_service`` (what is in the file, how it is matched) and its two front doors, REST (``app/api/share.py``)
and MCP (``app/api/mcp_share.py``): validates what the caller sent, checks the switch for full files and turns the
file into bytes and back. Encryption and the error classes are those of ``account_export_transport``.
"""
from __future__ import annotations

import json
from datetime import date
from typing import Any, Dict, List, Literal, Optional, Tuple, Union

from pydantic import BaseModel, ConfigDict, Field, StrictInt, ValidationError
from sqlalchemy.orm import Session

from app import config
from app.features import is_enabled
from app.schemas.account_export import BundleFormatError
from app.schemas.share import SHARE_KIND, ShareFile, parse_share
from app.services import account_export_transport as files
from app.services import share_service as service
from app.services.account_export_service import AccountExportError

FULL_FLAG = "account_export_import"  # notes, activities and opportunities follow the switch of the account export
FULL_OFF = "Exporting with notes and activities needs \"Account export and import\" (Settings, Admin, Features), which is switched off."


class FullExportOff(ValueError):
    """``full`` was asked for while the feature switch is off. HTTP 403."""


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


Picked = Optional[Union[Literal["all"], List[StrictInt]]]


class ShareExportRequest(_Strict):
    groups: Picked = None
    accounts: Picked = None
    people: Picked = None
    customers: Picked = None
    include_linked: bool = True
    include_archived: Optional[bool] = None
    include_personal: bool = False
    full: bool = False
    include_sensitive: bool = False
    include_attachments: bool = True
    max_attachment_mb: int = Field(files.DEFAULT_MAX_ATTACHMENT_MB, ge=1, le=files.MAX_ATTACHMENT_MB)
    passphrase: Optional[str] = Field(None, repr=False)

    def selection(self) -> service.ShareRequest:
        return service.ShareRequest(**self.model_dump(exclude={"passphrase"}))


class _Decision(_Strict):
    action: Literal["use", "create", "skip"]
    id: Optional[StrictInt] = None


class _Options(_Strict):
    decisions: Dict[str, _Decision] = Field(default_factory=dict)
    links: Dict[str, List[Union[StrictInt, str]]] = Field(default_factory=dict)
    fill_empty: bool = True
    content: bool = True


def _problems(exc: ValidationError) -> str:
    return "; ".join(f"{'.'.join(str(p) for p in e['loc'])}: {e['msg']}" for e in exc.errors()[:5])  # never the input (passphrase)


def parse_request(payload: Any) -> ShareExportRequest:
    if not isinstance(payload, dict):
        raise files.OptionsInvalid("The request must be a JSON object")
    try:
        return ShareExportRequest(**payload)
    except ValidationError as exc:
        raise files.OptionsInvalid("Invalid export request: " + _problems(exc)) from None


def parse_options(raw: Any) -> service.ShareOptions:
    try:
        data = json.loads(raw) if isinstance(raw, str) and raw.strip() else (raw or {})
        if not isinstance(data, dict):
            raise ValueError
    except ValueError:
        raise files.OptionsInvalid("options must be a JSON object") from None
    try:
        return service.ShareOptions(**_Options(**data).model_dump())
    except ValidationError as exc:
        raise files.OptionsInvalid("Invalid import options: " + _problems(exc)) from None


def summary(db: Session, req: ShareExportRequest) -> Dict[str, Any]:
    _check_full(db, req)
    result = service.export_summary(db, req.selection())
    if result["content"] and result["content"]["size_mb"] > config.ACCOUNT_IMPORT_MAX_MB:
        result["warnings"].append(
            f"The file will be about {result['content']['size_mb']:.0f} MB. A Bublex accepts files up to {config.ACCOUNT_IMPORT_MAX_MB} MB "
            "(ACCOUNT_IMPORT_MAX_MB): leave the attachments out, choose fewer accounts, or use a backup to move everything.")
    return result


def _check_full(db: Session, req: ShareExportRequest) -> None:
    if req.full and not is_enabled(db, FULL_FLAG):
        raise FullExportOff(FULL_OFF)


def build_export(db: Session, req: ShareExportRequest) -> Tuple[Dict[str, Any], bytes, str]:
    """``(share dict, file bytes, file name)``."""
    _check_full(db, req)
    encrypt = bool(req.passphrase)
    files.check_export_request(req.include_sensitive, encrypt, req.passphrase, req.max_attachment_mb)
    try:
        share = service.build_share(db, req.selection(), encrypted=encrypt)
    except AccountExportError as exc:
        raise files.ExportRefused(str(exc)) from None
    ext = files.ENCRYPTED_SHARE_EXTENSION if encrypt else files.SHARE_EXTENSION
    return share, files.serialise(share, req.passphrase), f"bublex-{'full' if req.full else 'share'}_{date.today().isoformat()}{ext}"


def decode(data: bytes, passphrase: Optional[str]) -> ShareFile:
    raw = files.decode_file(data, passphrase, "a Bublex share file")
    if raw.get("kind") != SHARE_KIND:
        if "account" in raw and "schema_version" in raw:
            raise files.BundleRejected("This is the export of one account. Import it with \"Import an account file\" (Settings, Import / Export).")
        raise files.BundleRejected("This file is not a Bublex share file.")
    try:
        return parse_share(raw)
    except BundleFormatError as exc:
        raise files.BundleRejected(str(exc)) from None


def _plan(db: Session, share: ShareFile, options: service.ShareOptions) -> service.SharePlan:
    try:
        return service.build_plan(db, share, options, content_allowed=is_enabled(db, FULL_FLAG))
    except AccountExportError as exc:
        raise files.OptionsInvalid(str(exc)) from None


def preview(db: Session, share: ShareFile, options: service.ShareOptions) -> Dict[str, Any]:
    return service.plan_to_dict(_plan(db, share, options))


def run_import(db: Session, share: ShareFile, options: service.ShareOptions) -> Dict[str, Any]:
    plan = _plan(db, share, options)
    if plan.blockers:
        raise files.ImportBlocked(plan.blockers, {})
    return service.apply_plan(db, plan)
