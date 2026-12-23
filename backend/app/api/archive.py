"""
Archive overview API
====================

    GET  /api/archive          - without ``kind``: everything that is archived in one answer (accounts with
                                 note/activity/opportunity counts, people, customers, clusters with their accounts as a
                                 list of {id, name}, notes and activities of active accounts, plus ``counts``). Not
                                 paged; kept for scripts. The Archive page uses the paged form below.
    GET  /api/archive?kind=... - one kind, filtered and paged (app/services/archive_browse.py):
                                 kind      accounts | people | contacts | clusters | notes | activities
                                           | deleted (notes in Recently deleted; not part of counts.total)
                                           (persons and customers still work)
                                 q         name, or title and account name (never note content)
                                 account_id, from, to (YYYY-MM-DD, inclusive), tz_offset (minutes east of UTC)
                                 source    activities: auto | manual
                                 sensitive notes: only | hide
                                 include_private  personal accounts are left out unless true or selected by account_id
                                 sort      recent (default) | oldest | name
                                 offset, limit (default 50, at most 200)
                                 Answer: {kind, items, total, offset, limit, has_more, sort, counts, facets}; counts per
                                 kind ignore every filter but include_private; facets: months (without the date filter),
                                 accounts (notes/activities, without the account filter), sources (activities).
                                 A note's date is its last change (notes have no archive timestamp): date_kind "changed".
    GET  /api/archive/counts   - archived rows per kind and total (include_private as above)
    POST /api/archive/delete   - permanently delete up to 200 ARCHIVED notes or activities, or notes in
                                 Recently deleted (kind "deleted"): body {kind, ids}; one result
                                 per id (ok / failed with reason); dependent data is cleaned up exactly like the single
                                 DELETE /api/notes/{id} and /api/action-items/{id} (app/services/permanent_delete.py).

Notes in Recently deleted come back with POST /api/notes/restore {ids}. Restore archived rows with POST /api/<kind>/{id}/restore (accounts, people, customers, clusters) or the bulk unarchive of
POST /api/notes/bulk and /api/action-items/bulk. Archived rows are hidden from the default lists and cross-account
views (see app/services/archive_filter.py). MCP: bublex_list_archive (same filters), bublex_archive, bublex_restore.
"""
from typing import List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.services import archive_browse
from app.services.archive_service import archive_overview

router = APIRouter()


@router.get("/archive")
def get_archive(
    kind: Optional[str] = None,
    q: Optional[str] = None,
    account_id: Optional[int] = None,
    date_from: Optional[str] = Query(None, alias="from"),
    date_to: Optional[str] = Query(None, alias="to"),
    source: Optional[str] = None,
    sensitive: Optional[str] = None,
    include_private: bool = False,
    sort: Optional[str] = None,
    offset: int = Query(0, ge=0),
    limit: int = Query(archive_browse.DEFAULT_LIMIT, ge=1, le=archive_browse.MAX_LIMIT),
    tz_offset: int = 0,
    db: Session = Depends(get_db),
):
    """Everything archived (no ``kind``), or one kind filtered and paged (see module docstring)."""
    if kind is None:
        return archive_overview(db)
    try:
        return archive_browse.browse(
            db, kind, q=q, account_id=account_id, date_from=date_from, date_to=date_to, source=source,
            sensitive=sensitive, include_private=include_private, sort=sort, offset=offset, limit=limit, tz_offset=tz_offset,
        )
    except archive_browse.ArchiveQueryError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/archive/counts")
def get_archive_counts(include_private: bool = False, db: Session = Depends(get_db)):
    """Archived rows per kind (accounts, people, contacts, clusters, notes, activities) and the total."""
    return archive_browse.kind_counts(db, include_private)


class ArchiveDeleteRequest(BaseModel):
    kind: Literal["notes", "activities", "deleted"]
    ids: List[int] = Field(..., description="Ids of archived notes or activities, or of notes in Recently deleted, 1 to 200")


@router.post("/archive/delete")
def delete_archived(request: ArchiveDeleteRequest, db: Session = Depends(get_db)):
    """Permanently delete archived notes or activities (one transaction, one result per id)."""
    try:
        return archive_browse.delete_archived(db, request.kind, request.ids)
    except archive_browse.ArchiveQueryError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
