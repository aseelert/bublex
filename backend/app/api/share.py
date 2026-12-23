"""
Share API: groups, accounts, people and customer contacts as a file
===================================================================

Give a colleague your groups (clusters), accounts, people and customer contacts as one ``.bublex-share`` file, in any
combination, without notes or activities; or, with ``full``, everything of the chosen accounts.

Endpoints:
    POST /api/share/export/preview  - What a file with this selection would hold: counts, warnings, rough size
    POST /api/share/export          - Download the file (JSON body, so a passphrase is never part of a URL)
    POST /api/share/import/preview  - Dry run: every record with its proposal (use, create), candidates, links. Writes nothing
    POST /api/share/import          - Import (blockers from the preview answer 422, a full free plan 402)

Export body:
    groups, accounts, people, customers   ``"all"``, a list of ids, or left out
    include_linked     default true: also what belongs to the chosen records (accounts of a group, team, contacts and
                       groups of an account, accounts of a person)
    include_archived   default: only with full. include_personal: default false
    full               default false. true adds notes, attachments, versions, links, activities, recurring activities,
                       opportunities, account health and LinkedIn. Needs the switch ``account_export_import`` (else 403)
    include_sensitive  only with full and a passphrase (else 400); include_attachments, max_attachment_mb
    passphrase         8+ characters: the file is encrypted (``.bublex-share.enc``). Never stored, logged or returned

Import (multipart form): ``file``, ``passphrase``, ``options`` (JSON string):
    decisions   {"p1": {"action": "use", "id": 12} | {"action": "create"} | {"action": "skip"}}; refs from the preview,
                records without a decision follow the proposal
    links       {"p1": ["a1", 7]}: the accounts of a person or contact, the groups of an account; a ref is a record of the
                file, a number an existing record. Replaces the links in the file for that record
    fill_empty  default true: empty fields of records that are used are filled. Nothing is ever overwritten
    content     default true: also import the notes and activities of a full file
    Errors: 400 not a share file or wrong passphrase, 413 too large, 422 invalid options or blockers.

Matching and rules: ``app/services/share_service.py``. The directory part has no feature switch. MCP:
``bublex_export_share``, ``bublex_preview_share_import``, ``bublex_import_share``. No database change.
"""
import logging
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from sqlalchemy.orm import Session

from app.api.account_export import _read_upload
from app.database import get_db
from app.services import account_export_transport as files
from app.services import share_transport as transport

router = APIRouter()
logger = logging.getLogger(__name__)


def _call(fn, *args):
    try:
        return fn(*args)
    except transport.FullExportOff as exc:
        raise HTTPException(status_code=403, detail=str(exc))
    except files.ImportBlocked as exc:
        raise HTTPException(status_code=422, detail={"message": "The import is blocked: " + str(exc), "blockers": exc.blockers})
    except files.OptionsInvalid as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except (files.BundleRejected, files.ExportRefused, transport.AccountExportError) as exc:
        raise HTTPException(status_code=400, detail=str(exc))


async def _body(request: Request) -> transport.ShareExportRequest:
    """Parsed here, not by FastAPI, so a validation error can never echo the passphrase."""
    try:
        payload = await request.json()
    except Exception:  # noqa: BLE001
        raise HTTPException(status_code=422, detail="Body must be a JSON object")
    return _call(transport.parse_request, payload)


@router.post("/share/export/preview")
def preview_share_export(req: transport.ShareExportRequest = Depends(_body), db: Session = Depends(get_db)):
    """Counts, warnings and the rough size of the file. Writes nothing."""
    return _call(transport.summary, db, req)


@router.post("/share/export")
def export_share(req: transport.ShareExportRequest = Depends(_body), db: Session = Depends(get_db)):
    """Download the chosen groups, accounts, people and contacts as a file."""
    _, data, filename = _call(transport.build_export, db, req)
    logger.info("Share file exported (%s bytes, full=%s, encrypted=%s)", len(data), req.full, bool(req.passphrase))
    return Response(
        content=data,
        media_type="application/octet-stream" if req.passphrase else "application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"', "Cache-Control": "no-store"},
    )


@router.post("/share/import/preview")
def preview_share_import(file: UploadFile = File(...), options: Optional[str] = Form(None), passphrase: Optional[str] = Form(None),
                         db: Session = Depends(get_db)):
    """What an import would do with every record. Writes nothing."""
    share = _call(transport.decode, _read_upload(file), passphrase)
    return _call(transport.preview, db, share, _call(transport.parse_options, options))


@router.post("/share/import")
def import_share(file: UploadFile = File(...), options: Optional[str] = Form(None), passphrase: Optional[str] = Form(None),
                 db: Session = Depends(get_db)):
    """Import a share file. Adds and links; never overwrites, archives or deletes."""
    share = _call(transport.decode, _read_upload(file), passphrase)
    return _call(transport.run_import, db, share, _call(transport.parse_options, options))
