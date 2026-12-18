"""
Duplicate check API
===================

Read-only check the UI calls before it creates a note, person, customer contact or
opportunity, so it can warn and offer "open existing". Nothing is created, merged or blocked
here; the create endpoints are unchanged (MCP create tools return the existing record).

Endpoint:
    POST /api/duplicates/check
        kind=note         account_id (required), title, content, exclude_id, threshold
                          exact title/text matches plus nearest neighbours from the embeddings
        kind=person       name, exclude_id
        kind=customer     name, email, exclude_id
        kind=opportunity  link, title, account_id, exclude_id

Response: ``{kind, enabled, matches[], semantic}``. ``enabled`` is false (and ``matches`` empty)
when the ``duplicate_check`` feature flag is off. ``semantic`` is only set for notes: false means
the embedding model was unreachable and only exact matches were checked; ``semantic_off`` names the reason when
search by meaning is off (``ai_off``, ``vector_store_off``, ``vector_store_unavailable``, #114): then title and text
are compared and nothing is embedded. Note matches carry the
title only, never the text, so sensitive notes do not leak.

Related files:
    - app/services/duplicate_detection.py: the matching rules
    - frontend/src/utils/duplicates/duplicateWarning.ts: wording of the warning
"""
from typing import Any, Dict, List, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.duplicate_detection import check_duplicates

router = APIRouter()


class DuplicateCheckRequest(BaseModel):
    kind: Literal["note", "person", "customer", "opportunity"]
    account_id: Optional[int] = None
    name: Optional[str] = None
    email: Optional[str] = None
    title: Optional[str] = None
    content: Optional[str] = None
    link: Optional[str] = None
    exclude_id: Optional[int] = Field(default=None, description="Record being edited; never reported as its own duplicate")
    threshold: Optional[float] = Field(default=None, ge=0.5, le=1.0, description="Note similarity, default 0.92")


class DuplicateCheckResponse(BaseModel):
    kind: str
    enabled: bool
    matches: List[Dict[str, Any]] = Field(default_factory=list)
    semantic: Optional[bool] = None
    # notes only: why nothing was compared by meaning (ai_off | vector_store_off | vector_store_unavailable, #114)
    semantic_off: Optional[str] = None


@router.post("/duplicates/check", response_model=DuplicateCheckResponse)
def check(request: DuplicateCheckRequest, db: Session = Depends(get_db)):
    """Find existing records that look like the one about to be created."""
    params = request.model_dump(exclude={"kind"})
    try:
        return check_duplicates(db, request.kind, **params)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
