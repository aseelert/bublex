"""
Email Capture API Endpoints
===========================

Create notes of type ``email`` from an ``.eml`` file or pasted e-mail text (BL-037).
Feature flags: ``email_capture`` (these endpoints, default on) and ``email_watcher`` (folder watcher,
default off); both are managed in Settings -> Admin. Requests return ``403`` while ``email_capture`` is off.

Endpoints:
    POST /api/email-capture/preview        - Parse only: subject, headers, body preview, attachments that
                                             would be stored/skipped, duplicate (by Message-ID) and
                                             contact suggestions. Writes nothing.
    POST /api/email-capture/import         - Create the note. Duplicate Message-ID -> 200 with
                                             ``duplicate: true`` and the existing note (no new note)
                                             unless ``allow_duplicate`` is set.
    GET  /api/email-capture/settings       - Watcher folder, account, flags, last run summary, recent captures
    PUT  /api/email-capture/settings       - Set ``watch_folder`` and ``default_account_id``
    POST /api/email-capture/watcher/run    - Process the watch folder now (works while the watcher flag is off)
    GET  /api/email-capture/captures       - Recent captures (``limit`` 1-200)

Input (preview / import) is multipart form data with either ``file`` (an .eml upload) or
``raw_text`` (pasted e-mail). Import also takes ``account_id`` (default account when omitted),
``person_ids`` / ``customer_ids`` (JSON list or comma separated; nothing is assigned unless given),
``is_sensitive``, ``include_attachments`` (default true) and ``allow_duplicate``.

Responses never create people or customer contacts: matches are returned as ``suggestions``
(customers by e-mail address, people by display name) for the caller to assign.

Related Files:
    - app/services/email_capture.py: parsing, limits, matching, note creation
    - app/services/email_watcher.py: the folder watcher
    - app/api/mcp_manage.py: bublex_import_email, bublex_get_email_capture_status, bublex_run_email_watcher
    - frontend/src/components/settings/sections/EmailCaptureSection.tsx
"""
import json
from typing import List, Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.features import is_enabled
from app.models.account import Account as AccountModel
from app.services import email_capture, email_watcher
from app.services.email_capture import EmailCaptureError, Limits

router = APIRouter(prefix="/email-capture")


class EmailCaptureSettingsUpdate(BaseModel):
    watch_folder: Optional[str] = None  # "" clears it
    default_account_id: Optional[int] = None  # 0 clears it


def _require_enabled(db: Session) -> None:
    if not is_enabled(db, "email_capture"):
        raise HTTPException(status_code=403, detail="Email capture is switched off (Settings → Admin).")


def _ids(value: Optional[str]) -> List[int]:
    if not value or not value.strip():
        return []
    try:
        data = json.loads(value) if value.strip().startswith("[") else [v for v in value.split(",") if v.strip()]
        return [int(v) for v in data]
    except (ValueError, TypeError):
        raise HTTPException(status_code=422, detail="Ids must be a JSON list or comma separated integers.")


async def _read_input(file: Optional[UploadFile], raw_text: Optional[str]) -> tuple:
    if file is not None:
        data = await file.read(Limits().message + 1)
        return data, file.filename
    if raw_text and raw_text.strip():
        return raw_text.encode("utf-8"), None
    raise HTTPException(status_code=422, detail="Send an .eml file or the pasted e-mail text.")


@router.post("/preview")
async def preview_email(
    file: Optional[UploadFile] = File(None),
    raw_text: Optional[str] = Form(None),
    db: Session = Depends(get_db),
):
    """Parse an e-mail and show what an import would do; nothing is written."""
    _require_enabled(db)
    data, _ = await _read_input(file, raw_text)
    try:
        return email_capture.preview_email(db, data)
    except EmailCaptureError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.post("/import")
async def import_email(
    file: Optional[UploadFile] = File(None),
    raw_text: Optional[str] = Form(None),
    account_id: Optional[int] = Form(None),
    person_ids: Optional[str] = Form(None),
    customer_ids: Optional[str] = Form(None),
    is_sensitive: bool = Form(False),
    include_attachments: bool = Form(True),
    allow_duplicate: bool = Form(False),
    db: Session = Depends(get_db),
):
    """Create an e-mail note. Returns the existing note (``duplicate: true``) for a known Message-ID."""
    _require_enabled(db)
    data, filename = await _read_input(file, raw_text)
    try:
        return email_capture.import_email(
            db, data, account_id=account_id, person_ids=_ids(person_ids), customer_ids=_ids(customer_ids),
            is_sensitive=is_sensitive, allow_duplicate=allow_duplicate, include_attachments=include_attachments,
            source="upload" if file is not None else "paste", filename=filename,
        )
    except EmailCaptureError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/settings")
def get_email_capture_settings(db: Session = Depends(get_db)):
    """Folder, account, flag states, the last watcher summary and the most recent captures."""
    return email_watcher.status(db)


@router.put("/settings")
def update_email_capture_settings(update: EmailCaptureSettingsUpdate, db: Session = Depends(get_db)):
    settings = email_watcher.get_settings(db)
    if update.watch_folder is not None:
        if update.watch_folder.strip():
            try:
                settings.watch_folder = str(email_watcher.check_folder(update.watch_folder))
            except ValueError as exc:
                raise HTTPException(status_code=422, detail=str(exc))
        else:
            settings.watch_folder = None
    if update.default_account_id is not None:
        if update.default_account_id == 0:
            settings.default_account_id = None
        else:
            if not db.query(AccountModel.id).filter(AccountModel.id == update.default_account_id).first():
                raise HTTPException(status_code=404, detail="Account not found")
            settings.default_account_id = update.default_account_id
    db.commit()
    return email_watcher.status(db)


@router.post("/watcher/run")
def run_watcher_now(db: Session = Depends(get_db)):
    """Process the watch folder now, also while the automatic watcher is off."""
    return email_watcher.run_once(db, force=True)


@router.get("/captures")
def list_captures(limit: int = 20, db: Session = Depends(get_db)):
    return email_capture.recent_captures(db, limit)
