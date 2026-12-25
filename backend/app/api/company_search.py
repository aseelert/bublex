"""
Company search API (#278)
=========================

Pages of Confluence and SharePoint for the words of a search. Behind the feature flag ``company_search`` (default off, 403
while off). Only the words are sent, only when this is called; the answer is not stored. No database change.

    GET    /api/company-search               what is connected (never a token)
    PUT    /api/company-search/confluence    {"address", "email", "token"}, checked first      DELETE removes it
    POST   /api/company-search/search        {"query", "limit"}: pages with title, link, excerpt, date

SharePoint signs in with ``/api/microsoft/company_search``. The search is a POST so the words do not end up in a log.
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.microsoft_signin import as_http
from app.database import get_db
from app.features import is_enabled
from app.services import company_search as svc
from app.services.connections.http import ConnectionProblem

router = APIRouter(prefix="/company-search")


class ConfluenceIn(BaseModel):
    address: str = Field(min_length=4, max_length=500)
    email: str = Field("", max_length=254)
    token: str = Field(min_length=10, max_length=1000)


class SearchIn(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    limit: int = Field(10, ge=1, le=svc.MAX_LIMIT)


def require(db: Session) -> None:
    if not is_enabled(db, svc.FLAG):
        raise HTTPException(status_code=403, detail="Company search is switched off (Settings → Connected tools).")


def search_pages(db: Session, query: str, limit: int):
    require(db)
    try:
        return svc.search(query, limit)
    except ConnectionProblem as problem:
        raise as_http(problem)


@router.get("")
def company_search_status(db: Session = Depends(get_db)):
    require(db)
    return svc.status()


@router.put("/confluence")
def put_confluence(body: ConfluenceIn, db: Session = Depends(get_db)):
    require(db)
    try:
        svc.connect_confluence(body.address, body.email, body.token)
    except ConnectionProblem as problem:
        raise as_http(problem)
    return svc.status()


@router.delete("/confluence", status_code=204)
def delete_confluence(db: Session = Depends(get_db)):
    """Works while the switch is off too."""
    svc.disconnect_confluence()


@router.post("/search")
def post_search(body: SearchIn, db: Session = Depends(get_db)):
    return search_pages(db, body.query, body.limit)
