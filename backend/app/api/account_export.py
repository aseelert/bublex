"""
Account Export and Import API (#113)
====================================

Hand one customer account over as a portable ``.bublex-account`` file and import such a file,
on this or another Bublex. Feature flag ``account_export_import`` (default off, Settings -> Admin):
every endpoint answers ``403`` while it is off.

Endpoints:
    GET  /api/accounts/{id}/export     - Download the account as a file (never encrypted, see below)
    POST /api/accounts/{id}/export     - Same, with a JSON body; the only way to encrypt (the UI uses this)
    POST /api/accounts/import/preview  - Dry run of an import: counts, matches, warnings, blockers; writes nothing
    POST /api/accounts/import          - Import a file (blockers from the preview answer 422)

Export parameters (query for GET, JSON body for POST):
    sections             comma separated (GET) or list (POST) of: people, customers, notes, attachments,
                         note_versions, note_links, activities, recurring, opportunities, tags, clusters.
                         Default: all. attachments, note_versions and note_links need notes. The account
                         itself is always included.
    include_sensitive    default false. Sensitive notes are then written as ``{"redacted": true}``
                         placeholders. true is refused with 400 unless encrypt is true (enforced here, not
                         only in the UI).
    include_attachments  default true; max_attachment_mb (default 25, 1-200) skips larger files
    encrypt, passphrase  POST only: AES-256-GCM (scrypt) container ``SYNACENC``, file ``*.bublex-account.enc``.
                         The passphrase needs 8+ characters. It is never stored, logged or returned; GET refuses
                         encrypt because query strings are written to access and request logs.
    Response: file download named ``<account-name>_<yyyy-mm-dd>.bublex-account`` (``.enc`` when
    encrypted); 404 unknown account; 400 rule broken. Only the one account's data is in the file.

Import (multipart form):
    file        the .bublex-account or .bublex-account.enc file (detected by its first bytes)
    options     JSON string: {"mode": "merge"|"replace"|"new", "sections": [...], "target_account_id": int|null,
                "people": "match_or_create"|"match_only", "customers": "match_or_create"|"match_only"|"skip",
                "allow_reimport": bool}. Defaults: merge, the sections of the file, matching or creating.
    passphrase  only for encrypted files (never stored, logged or returned)
    Errors: 400 not a bundle / database backup / wrong passphrase / damaged; 413 file larger than
    ``ACCOUNT_IMPORT_MAX_MB`` (default 200); 422 invalid options, schema_version newer than this Bublex
    understands, or blockers from the preview; 403 flag off.

What the import does (matching by fingerprint, merge additive and idempotent, replace archives and never
deletes, new creates "<Name> (imported YYYY-MM-DD)") is defined in ``app/services/account_export_service.py``.
File handling, encryption and options live in ``app/services/account_export_transport.py``. MCP:
``bublex_export_account``, ``bublex_preview_account_import``, ``bublex_import_account``.
"""
import logging
from typing import List, Optional, Union

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from pydantic import BaseModel, ConfigDict, ValidationError
from sqlalchemy.orm import Session

from app import config
from app.database import get_db
from app.features import is_enabled
from app.models.account import Account as AccountModel
from app.services import account_export_transport as transport

router = APIRouter()
logger = logging.getLogger(__name__)

FLAG = "account_export_import"
READ_CHUNK = 1024 * 1024


def _require_enabled(db: Session) -> None:
    if not is_enabled(db, FLAG):
        raise HTTPException(status_code=403, detail="Account export and import is switched off (Settings → Admin → Features).")


class ExportRequest(BaseModel):
    """Body of POST /accounts/{id}/export. ``passphrase`` is a plain str, checked in the handler."""
    model_config = ConfigDict(extra="forbid")

    sections: Optional[Union[List[str], str]] = None
    include_sensitive: bool = False
    include_attachments: bool = True
    max_attachment_mb: int = transport.DEFAULT_MAX_ATTACHMENT_MB
    encrypt: bool = False
    passphrase: Optional[str] = None


def _account_or_404(db: Session, account_id: int) -> AccountModel:
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise HTTPException(status_code=404, detail="Account not found")
    return account


def _export_response(db: Session, account_id: int, req: ExportRequest) -> Response:
    _require_enabled(db)
    account = _account_or_404(db, account_id)
    try:
        sections = transport.parse_sections(req.sections)
        bundle, data = transport.build_export(
            db,
            account_id,
            sections,
            include_sensitive=req.include_sensitive,
            encrypt=req.encrypt,
            passphrase=req.passphrase,
            include_attachments=req.include_attachments,
            max_attachment_mb=req.max_attachment_mb,
        )
    except transport.ExportRefused as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    filename = transport.export_filename(account.name, req.encrypt)
    logger.info("Account %s exported (%s bytes, encrypted=%s)", account_id, len(data), req.encrypt)
    return Response(
        content=data,
        media_type="application/octet-stream" if req.encrypt else "application/json",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store",
            "X-Bundle-Id": str(bundle.get("bundle_id", "")),
        },
    )


@router.get("/accounts/{account_id}/export")
def export_account_get(
    account_id: int,
    sections: Optional[str] = Query(None, description="Comma separated; default all"),
    include_sensitive: bool = False,
    include_attachments: bool = True,
    max_attachment_mb: int = Query(transport.DEFAULT_MAX_ATTACHMENT_MB, ge=1, le=transport.MAX_ATTACHMENT_MB),
    encrypt: bool = False,
    db: Session = Depends(get_db),
):
    """Download an account as a plain ``.bublex-account`` file. Encrypting needs POST (passphrase in the body)."""
    _require_enabled(db)
    if encrypt:
        raise HTTPException(
            status_code=400,
            detail="Encrypted exports need POST /api/accounts/{id}/export with the passphrase in the JSON body "
                   "(a passphrase in the URL would end up in logs).",
        )
    req = ExportRequest(
        sections=sections,
        include_sensitive=include_sensitive,
        include_attachments=include_attachments,
        max_attachment_mb=max_attachment_mb,
    )
    return _export_response(db, account_id, req)


@router.post("/accounts/{account_id}/export")
async def export_account_post(account_id: int, request: Request, db: Session = Depends(get_db)):
    """Download an account, optionally encrypted. The body is parsed here so a validation error can never echo the passphrase."""
    _require_enabled(db)
    try:
        payload = await request.json()
    except Exception:  # noqa: BLE001
        raise HTTPException(status_code=422, detail="Body must be a JSON object")
    if not isinstance(payload, dict):
        raise HTTPException(status_code=422, detail="Body must be a JSON object")
    try:
        req = ExportRequest(**payload)
    except ValidationError as exc:
        problems = [f"{'.'.join(str(p) for p in err['loc'])}: {err['msg']}" for err in exc.errors()]  # no 'input'
        raise HTTPException(status_code=422, detail="Invalid export request: " + "; ".join(problems))
    return _export_response(db, account_id, req)


def _read_upload(file: UploadFile) -> bytes:
    limit = config.ACCOUNT_IMPORT_MAX_MB * 1024 * 1024
    parts = []
    size = 0
    while True:
        block = file.file.read(READ_CHUNK)
        if not block:
            break
        size += len(block)
        if size > limit:
            raise HTTPException(
                status_code=413,
                detail=f"The file is larger than the limit of {config.ACCOUNT_IMPORT_MAX_MB} MB (ACCOUNT_IMPORT_MAX_MB).",
            )
        parts.append(block)
    if not size:
        raise HTTPException(status_code=400, detail="The file is empty.")
    return b"".join(parts)


def _load(file: UploadFile, options: Optional[str], passphrase: Optional[str]):
    data = _read_upload(file)
    try:
        bundle = transport.decode_bundle(data, passphrase)
        return bundle, transport.parse_options(options, bundle)
    except transport.BundleRejected as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except (transport.BundleTooNew, transport.OptionsInvalid) as exc:
        raise HTTPException(status_code=422, detail=str(exc))


def _service_call(fn, *args):
    try:
        return fn(*args)
    except transport.ImportBlocked as exc:
        raise HTTPException(status_code=422, detail={"message": "The import is blocked: " + str(exc), "blockers": exc.blockers})
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except ImportError:
        raise HTTPException(status_code=501, detail="Account import is not available in this build.")


@router.post("/accounts/import/preview")
def preview_account_import(
    file: UploadFile = File(...),
    options: Optional[str] = Form(None),
    passphrase: Optional[str] = Form(None),
    db: Session = Depends(get_db),
):
    """What an import would do (counts, matches, warnings, blockers). Writes nothing."""
    _require_enabled(db)
    bundle, opts = _load(file, options, passphrase)
    return _service_call(transport.run_preview, db, bundle, opts)


@router.post("/accounts/import")
def import_account(
    file: UploadFile = File(...),
    options: Optional[str] = Form(None),
    passphrase: Optional[str] = Form(None),
    db: Session = Depends(get_db),
):
    """Import an account file. Blockers found by the preview answer 422 and nothing is written."""
    _require_enabled(db)
    bundle, opts = _load(file, options, passphrase)
    return _service_call(transport.run_import, db, bundle, opts)
