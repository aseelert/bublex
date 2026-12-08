"""
Merge duplicates API (G7)
=========================

Merge duplicate people, customer contacts and accounts. No database change, no feature flag.

Endpoints:
    GET  /api/merge/candidates?kind=person|customer|account[&include_private=]
         Groups of active records with the same normalised name or e-mail: ``{kind, groups: [{reason, records[]}]}``.
    POST /api/merge/{kind}   body: target_id, source_ids[1-20], originals (archive|delete|keep, default archive), dry_run
         Moves everything that hangs on the sources (notes, activities, opportunities, team, contacts, links,
         LinkedIn data) to the target without duplicating links the target already has, then archives
         (default, restorable in Settings -> Archive), deletes or keeps the sources. ``dry_run`` returns the same
         ``moved`` counts and writes nothing (the UI shows them in the confirm dialog). Errors: 404 unknown record,
         422 rule broken (target is a source, archived target, personal with normal account, default activity account).
         Notes of merged accounts are queued for re-indexing.

Related files: app/services/entity_merge.py, app/api/mcp_manage.py (``bublex_merge_records``,
``bublex_find_merge_candidates``), docs/features/merge-import-export.md.
"""
from typing import List, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.entity_merge import MAX_SOURCES, MergeError, find_candidates, merge_records

router = APIRouter()


class MergeRequest(BaseModel):
    target_id: int = Field(ge=1)
    source_ids: List[int] = Field(min_length=1, max_length=MAX_SOURCES)
    originals: Literal["archive", "delete", "keep"] = "archive"
    dry_run: bool = False


@router.get("/merge/candidates")
def merge_candidates(kind: Literal["person", "customer", "account"], include_private: bool = False, db: Session = Depends(get_db)):
    """Groups of records that look like duplicates (same normalised name or e-mail)."""
    return {"kind": kind, "groups": find_candidates(db, kind, include_private)}


@router.post("/merge/{kind}")
def merge(kind: Literal["person", "customer", "account"], request: MergeRequest, db: Session = Depends(get_db)):
    """Merge the source records into the target (see the module docstring)."""
    try:
        return merge_records(db, kind, request.target_id, request.source_ids, request.originals, request.dry_run)
    except MergeError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message)
