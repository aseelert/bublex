"""
Sponsorship API
===============

The sponsor token of this installation and the free note limit (``app/sponsor.py``).

Endpoints:
    GET    /api/sponsor          - plan, who it is licensed to, end date, note count and limit. Never the token.
    PUT    /api/sponsor/token    - Body ``{"token": "..."}``: store a token. ``400`` with a readable reason when it is
                                   not valid or has ended; nothing changes then.
    DELETE /api/sponsor/token    - remove the stored token (back to the free plan; no data is touched).
    PUT    /api/sponsor/settings - Body ``{"auto_refresh": true|false}``: let Bublex fetch a fresh token by itself.
    POST   /api/sponsor/refresh  - ask the token page for a fresh token now (only when one is configured).

A request that would add a note beyond the free limit answers ``402`` with
``{"error": "note_limit", "detail": "...", "count": n, "limit": n}`` (handler in ``main.py``).

Not available through MCP on purpose, except the read-only ``bublex_get_sponsorship``: a token is entered by the
person who sponsors, not by an assistant.
"""
import logging

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app import sponsor
from app.database import get_db

logger = logging.getLogger(__name__)
router = APIRouter()


class TokenRequest(BaseModel):
    token: str


class SettingsRequest(BaseModel):
    auto_refresh: bool


@router.get("/sponsor")
def get_sponsorship(db: Session = Depends(get_db)):
    """Sponsorship status and the note limit of this database."""
    return sponsor.status(db)


@router.put("/sponsor/token")
def set_token(request: TokenRequest, db: Session = Depends(get_db)):
    """Store a sponsor token."""
    if sponsor.branding.env("SPONSOR_TOKEN"):
        raise HTTPException(status_code=409, detail="The token of this installation is set by the environment variable BUBLEX_SPONSOR_TOKEN; change it there.")
    try:
        grant = sponsor.save_token(request.token)
    except sponsor.InvalidToken as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    logger.info("Sponsor token stored (plan %s)", grant.plan)
    return sponsor.status(db)


@router.delete("/sponsor/token")
def delete_token(db: Session = Depends(get_db)):
    """Remove the stored sponsor token."""
    sponsor.remove_token()
    return sponsor.status(db)


@router.put("/sponsor/settings")
def update_settings(request: SettingsRequest, db: Session = Depends(get_db)):
    """Switch the automatic token refresh on or off."""
    sponsor.set_auto_refresh(request.auto_refresh)
    return sponsor.status(db)


@router.post("/sponsor/refresh")
def refresh_now(db: Session = Depends(get_db)):
    """Ask the token page for a fresh token now."""
    if not sponsor.sponsor_url():
        raise HTTPException(status_code=409, detail="No token page is configured yet. Paste a new token instead.")
    result = sponsor.refresh_if_due(force=True)
    return {"refresh": result, **sponsor.status(db)}
