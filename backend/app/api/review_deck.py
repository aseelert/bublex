"""
Review deck API (#274)
======================

A PowerPoint file for a customer review, made from one account (see ``services/review_deck.py``). Behind the feature
flag ``review_deck`` (default on, 403 while off). No database change, no AI, nothing leaves this computer.

    GET  /api/accounts/{id}/review-deck?since=&until=&include=     every line the deck would have (writes nothing)
    POST /api/accounts/{id}/review-deck                            the .pptx file

``since``/``until`` are ISO dates (default: the last 90 days). ``include`` (repeatable) adds ``internal_notes``,
``goals``, ``stages`` or ``amounts``; none of them is in the deck by default and sensitive notes never are. In the POST
body ``keep`` is the list of line ids from the preview that stay; without it every line stays.
"""
from datetime import date
from typing import Any, Dict, List, Optional
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.features import is_enabled
from app.services import review_deck as svc

router = APIRouter()


class ReviewDeckRequest(BaseModel):
    since: Optional[date] = None
    until: Optional[date] = None
    include: List[str] = Field(default_factory=list)
    keep: Optional[List[str]] = Field(default=None, max_length=1000)
    title: Optional[str] = Field(default=None, max_length=200)
    subtitle: Optional[str] = Field(default=None, max_length=200)


def require(db: Session) -> None:
    if not is_enabled(db, svc.FLAG):
        raise HTTPException(status_code=403, detail="The review deck is switched off (Settings → Admin → Features).")


def content_for(db: Session, account_id: int, since: Optional[date], until: Optional[date], include: List[str]) -> Dict[str, Any]:
    require(db)
    try:
        return svc.build_content(db, account_id, svc.parse_request(since, until, include))
    except svc.DeckError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/accounts/{account_id}/review-deck")
def preview_review_deck(account_id: int, since: Optional[date] = None, until: Optional[date] = None,
                        include: List[str] = Query(default=[]), db: Session = Depends(get_db)):
    """Every line the review deck would have, by section. Writes nothing."""
    return content_for(db, account_id, since, until, include)


@router.post("/accounts/{account_id}/review-deck")
def create_review_deck(account_id: int, body: ReviewDeckRequest, db: Session = Depends(get_db)):
    """The review deck as a PowerPoint file with the lines that were kept."""
    content = svc.keep_lines(content_for(db, account_id, body.since, body.until, body.include), keep=body.keep)
    data = svc.render(content, body.title, body.subtitle)
    ascii_name = content["filename"].encode("ascii", "ignore").decode() or "review.pptx"
    return Response(content=data, media_type=svc.MIME, headers={
        "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(content['filename'])}"})
