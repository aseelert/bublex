"""CSV import API endpoint.

Endpoints:
    POST /import/csv  - Import accounts and people from an uploaded CSV file (multipart field ``file``).

The file uses the legacy wide format (one row per account, one column per role; see
``docs/import-templates/legacy_wide_format.csv``). The endpoint used to read one hardcoded file
from the project root, which made it unusable; it now takes the file from the request.
There is no UI for it (the Data Import screen was removed) and no MCP tool: bulk loading from
MCP clients goes through the create tools. Existing accounts and people are updated, not duplicated.
"""
import logging
import os
import tempfile
from pathlib import Path

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import entity_history
from app.services.csv_import_service import CSVImportService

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
