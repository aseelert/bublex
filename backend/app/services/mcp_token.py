"""
MCP bearer token (BL-001)
=========================

One token protects ``/mcp``. Rules:

* It is created the first time it is needed (``get_or_create_token``) and stored in ``mcp_settings``.
* It never changes by itself: not on restart, not on upgrade, not when a second client is set up.
  Only ``regenerate_token`` (the "Regenerate token" button) replaces it.
* 32 random bytes, urlsafe, prefix ``syn_``. Compared in constant time.
* It is never logged and never returned by an MCP tool.
"""
from __future__ import annotations

import hmac
import secrets
from datetime import datetime
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.mcp_settings import McpSettings

TOKEN_PREFIX = "syn_"
TOKEN_BYTES = 32
SETTINGS_ID = 1


def generate_token() -> str:
    return TOKEN_PREFIX + secrets.token_urlsafe(TOKEN_BYTES)


def get_or_create_row(db: Session) -> McpSettings:
    row = db.get(McpSettings, SETTINGS_ID)
    if row is not None:
        return row
    try:
        row = McpSettings(id=SETTINGS_ID, token=generate_token())
        db.add(row)
        db.commit()
    except IntegrityError:  # two requests created it at the same moment: keep the winner
        db.rollback()
        row = db.get(McpSettings, SETTINGS_ID)
    db.refresh(row)
    return row


def get_or_create_token(db: Session) -> str:
    return get_or_create_row(db).token


def regenerate_token(db: Session) -> McpSettings:
    """Replace the token. Every MCP client has to be given the new one afterwards."""
    row = get_or_create_row(db)
    row.token = generate_token()
    row.regenerated_at = datetime.now()
    db.commit()
    db.refresh(row)
    return row


def bearer_from_header(authorization: Optional[str]) -> Optional[str]:
    """The token of an ``Authorization: Bearer <token>`` header, or None."""
    if not authorization:
        return None
    scheme, _, value = authorization.strip().partition(" ")
    value = value.strip()
    if scheme.lower() != "bearer" or not value:
        return None
    return value


def verify_token(db: Session, presented: Optional[str]) -> bool:
    """Constant-time comparison with the stored token (creates it if it does not exist yet)."""
    if not presented:
        return False
    expected = get_or_create_token(db)
    return hmac.compare_digest(presented.encode("utf-8"), expected.encode("utf-8"))
