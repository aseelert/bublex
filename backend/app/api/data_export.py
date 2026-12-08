"""
Data export API (G8)
====================

Download notes or accounts as a flat file. No database change, no feature flag.

Endpoint:
    GET /api/export/{kind}?format=csv|json|md[&account_id=][&include_archived=][&include_private=]
        kind = ``notes`` or ``accounts``. Answers the file (``Content-Disposition: attachment``,
        ``bublex-<kind>-<yyyy-mm-dd>.<ext>``) and ``X-Export-Count``.
        Sensitive notes are placeholders only (id, account, date; title ``[sensitive note]``; no content, tags or people).
        Personal and archived accounts are left out unless asked for. CSV cells starting with ``= + - @`` are
        prefixed with ``'`` (formula safety). 404 unknown account; 422 bad kind/format or more than 20000 notes.

This is a plain data export. For handing one account over to another Bublex use ``/api/accounts/{id}/export``.
MCP: ``bublex_export_data`` (returns the text; larger exports: filter by account).
"""
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.data_export import ExportError, export_data

router = APIRouter()


@router.get("/export/{kind}")
def export_file(
    kind: Literal["notes", "accounts"],
    format: Literal["csv", "json", "md"] = "csv",
    account_id: Optional[int] = None,
    include_archived: bool = False,
    include_private: bool = False,
    db: Session = Depends(get_db),
):
    """Download notes or accounts as CSV, JSON or Markdown."""
    try:
        result = export_data(db, kind, format, account_id, include_archived, include_private)
    except ExportError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message)
    body = ("\ufeff" if format == "csv" else "") + result["content"]  # BOM: Excel reads umlauts correctly
    return Response(
        content=body.encode("utf-8"),
        media_type=f"{result['media_type']}; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{result["filename"]}"', "X-Export-Count": str(result["count"])},
    )
