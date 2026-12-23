"""CSV import API endpoint.

Endpoints:
    POST /import/csv  - Import accounts and people from an uploaded CSV file (multipart field ``file``).

The file uses the legacy wide format (one row per account, one column per role; see
``docs/import-templates/legacy_wide_format.csv``). The endpoint used to read one hardcoded file
from the project root, which made it unusable; it now takes the file from the request.
There is no UI for it (the Data Import screen was removed) and no MCP tool: bulk loading from
MCP clients goes through the create tools. Existing accounts and people are updated, not duplicated.

Mapping wizard (G8): for any other CSV layout (also ``;`` separated or Windows-1252 files from Excel)
    POST /import/csv/preview  - multipart ``file`` (+ optional ``delimiter``): headers, detected delimiter, row count,
                                first 5 rows and a suggested mapping. Writes nothing.
    POST /import/csv/mapped   - multipart ``file``, ``mapping`` (JSON: ``{"account": col, "region"|"city"|"address": col|null,
                                "people": {col: role name}}``), optional ``delimiter`` and ``dry_run`` (true = report
                                counts only). Returns ``{message, statistics}``. 400 for a mapping the file cannot satisfy.

Markdown files as notes (#245, app/services/markdown_import.py):
    POST /import/markdown     - multipart ``files`` (.md, .markdown, pictures, or one .zip), ``account_id``, ``dry_run`` (default
                                true = preview, writes nothing) and ``info`` (JSON list in the order of ``files``: ``{"path",
                                "modified"}``, the path inside the folder and the last change in seconds since 1970; optional).
                                Returns the counts (files, new, existing, images), ``room`` under the free note limit (null =
                                unlimited), ``fits`` and one row per file. 402 ``note_limit`` when it does not fit.
MCP: ``bublex_preview_csv_import`` and ``bublex_import_csv`` (file content as ``csv_text``).
"""
import logging
import os
import tempfile
from pathlib import Path

import json
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from starlette.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import entity_history, markdown_import
from app.services.csv_import_service import CSVImportService, MappingError, import_mapped, preview_csv

router = APIRouter()
logger = logging.getLogger(__name__)

MAX_CSV_BYTES = 5 * 1024 * 1024


@router.post("/import/csv")
def import_csv(file: UploadFile = File(...), db: Session = Depends(get_db)):
    """Import accounts and persons from an uploaded CSV file (legacy wide format)."""
    data = file.file.read(MAX_CSV_BYTES + 1)
    if len(data) > MAX_CSV_BYTES:
        raise HTTPException(status_code=413, detail="CSV file is larger than 5 MB")
    if not data.strip():
        raise HTTPException(status_code=400, detail="CSV file is empty")

    handle, temp_name = tempfile.mkstemp(suffix=".csv")
    try:
        with os.fdopen(handle, "wb") as temp_file:
            temp_file.write(data)
        with entity_history.event_source("import"):
            result = CSVImportService(db).import_from_file(Path(temp_name))
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001 - report any parse/DB problem to the caller
        db.rollback()
        logger.exception("CSV import failed")
        raise HTTPException(status_code=500, detail=f"Error importing CSV: {exc}")
    finally:
        try:
            os.unlink(temp_name)
        except OSError:
            pass

    return {
        "message": "CSV import completed successfully",
        "statistics": result,
    }


def _read_upload(file: UploadFile) -> bytes:
    data = file.file.read(MAX_CSV_BYTES + 1)
    if len(data) > MAX_CSV_BYTES:
        raise HTTPException(status_code=413, detail="CSV file is larger than 5 MB")
    if not data.strip():
        raise HTTPException(status_code=400, detail="CSV file is empty")
    return data


@router.post("/import/csv/preview")
def import_csv_preview(file: UploadFile = File(...), delimiter: Optional[str] = Form(None)):
    """Headers, sample rows and a suggested column mapping of an uploaded CSV. Writes nothing."""
    try:
        return preview_csv(_read_upload(file), delimiter or None)
    except MappingError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/import/csv/mapped")
def import_csv_mapped(
    file: UploadFile = File(...),
    mapping: str = Form(...),
    delimiter: Optional[str] = Form(None),
    dry_run: bool = Form(False),
    db: Session = Depends(get_db),
):
    """Import an uploaded CSV with the column mapping the user chose (``dry_run`` only counts)."""
    try:
        parsed = json.loads(mapping)
        if not isinstance(parsed, dict):
            raise ValueError
    except ValueError:
        raise HTTPException(status_code=400, detail="mapping must be a JSON object")
    data = _read_upload(file)
    try:
        stats = import_mapped(db, data, parsed, delimiter or None, dry_run)
    except MappingError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:  # noqa: BLE001
        db.rollback()
        logger.exception("Mapped CSV import failed")
        raise HTTPException(status_code=500, detail=f"Error importing CSV: {exc}")
    return {"message": "CSV preview only, nothing was written" if dry_run else "CSV import completed successfully", "statistics": stats}


@router.post("/import/markdown")
async def import_markdown(request: Request, db: Session = Depends(get_db)):
    """Import Markdown files as notes of one account, or preview it (see the module docstring)."""
    async with request.form(max_files=markdown_import.MAX_FILES + 1000, max_fields=10) as form:  # FastAPI's own limit is 1000 files
        files = [f for f in form.getlist("files") if hasattr(f, "file")]
        try:
            account_id = int(form.get("account_id") or "")
            info = json.loads(form.get("info") or "[]")
            entries = [(str(i.get("path") or f.filename or ""), float(i["modified"]) if i.get("modified") else None, f.file)
                       for f, i in zip(files, info + [{}] * (len(files) - len(info)))]
        except (AttributeError, KeyError, TypeError, ValueError):
            raise HTTPException(status_code=422, detail="account_id must be a number and info a JSON list of {path, modified}")
        dry_run = str(form.get("dry_run") or "true").lower() not in ("false", "0")
        return await run_in_threadpool(_import_markdown, db, account_id, entries, dry_run)


def _import_markdown(db: Session, account_id: int, entries: list, dry_run: bool):
    try:
        sources, skipped = markdown_import.read_uploads(entries)
        return markdown_import.run_import(db, account_id, sources, skipped, dry_run)
    except markdown_import.ImportRefused as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
