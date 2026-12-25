"""
Microsoft sign-in API of the connected tools
============================================

One sign-in per tool, each behind the switch of that tool (``task_sync``, ``chat_capture``, ``company_search``). The answer
never holds a token. How it works: ``app/services/connections/microsoft.py``.

    GET    /api/microsoft/{feature}         app ID, tenant, permissions, signed in or not
    POST   /api/microsoft/{feature}/start   {"client_id", "tenant", "wide"}: the code to enter at Microsoft
    POST   /api/microsoft/{feature}/poll    {"state": "waiting" | "signed_in"}
    DELETE /api/microsoft/{feature}         sign out here
"""
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.features import is_enabled
from app.services import task_sync
from app.services.connections import microsoft
from app.services.connections.http import ConnectionProblem

router = APIRouter(prefix="/microsoft")
Feature = Literal["task_sync", "chat_capture", "company_search"]


class StartIn(BaseModel):
    client_id: str = Field(max_length=100)
    tenant: str = Field("", max_length=253)
    wide: bool = False  # also the permission that often needs an administrator (WIDE in microsoft.py)


def as_http(problem: ConnectionProblem) -> HTTPException:
    """Never 401: the frontend reads that as "log in to Bublex"."""
    return HTTPException(status_code={"offline": 502, "limit": 503, "missing": 404, "changed": 409}.get(problem.kind, 400), detail=str(problem))


def _require(db: Session, feature: str) -> None:
    if not is_enabled(db, feature):
        raise HTTPException(status_code=403, detail="This connection is switched off (Settings → Connected tools).")


@router.get("/{feature}")
def microsoft_status(feature: Feature, db: Session = Depends(get_db)):
    _require(db, feature)
    return microsoft.status(feature)


@router.post("/{feature}/start")
def microsoft_start(feature: Feature, body: StartIn, db: Session = Depends(get_db)):
    _require(db, feature)
    try:
        return microsoft.start(feature, body.client_id, body.tenant, body.wide)
    except ConnectionProblem as problem:
        raise as_http(problem)


@router.post("/{feature}/poll")
def microsoft_poll(feature: Feature, db: Session = Depends(get_db)):
    _require(db, feature)
    try:
        out = microsoft.poll(feature)
    except ConnectionProblem as problem:
        raise as_http(problem)
    if feature == "task_sync" and out["state"] == "signed_in":
        task_sync.signed_in_again()
    return out


@router.delete("/{feature}", status_code=204)
def microsoft_sign_out(feature: Feature, db: Session = Depends(get_db)):
    """Works while the switch is off too, so a sign-in can always be removed."""
    microsoft.sign_out(feature)
