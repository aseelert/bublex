"""
MCP Settings API Endpoints
==========================

The bearer token MCP clients need for ``/mcp`` (BL-001). Used by Settings -> MCP.

Endpoints:
    GET  /api/mcp-settings                    - ``{token, token_required, created_at, regenerated_at}``.
                                                Creates the token on first use. ``token_required`` mirrors the
                                                feature flag ``mcp_token_required`` (Settings -> Admin).
    POST /api/mcp-settings/regenerate-token   - Replace the token. The old one stops working at once, every
                                                MCP client must be updated.

Security notes:
    - These endpoints are NOT available as MCP tools (an assistant must not read or rotate the key it is
      authenticated with); see ``NOT_EXPOSED['mcp-settings']`` in tests/test_mcp_parity.py.
    - The Origin/Host rules in app/middleware/request_guard.py apply: a foreign web page cannot call
      ``regenerate-token`` (403) nor read the token.

Related Files:
    - app/services/mcp_token.py: token creation, comparison, regeneration
    - app/models/mcp_settings.py: ``mcp_settings`` table
    - frontend/src/services/api/mcp.api.ts, components/settings/sections/McpSection.tsx
"""
from datetime import datetime
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app import features
from app.database import get_db
from app.services import mcp_token

router = APIRouter()


class McpSettingsResponse(BaseModel):
    token: str
    token_required: bool
    created_at: Optional[datetime] = None
    regenerated_at: Optional[datetime] = None


def _response(db: Session, row) -> McpSettingsResponse:
    return McpSettingsResponse(
        token=row.token,
        token_required=features.is_enabled(db, "mcp_token_required"),
        created_at=row.created_at,
        regenerated_at=row.regenerated_at,
    )


@router.get("/mcp-settings", response_model=McpSettingsResponse)
def get_mcp_settings(db: Session = Depends(get_db)) -> McpSettingsResponse:
    """The MCP token (created on first use) and whether /mcp requires it."""
    return _response(db, mcp_token.get_or_create_row(db))


@router.post("/mcp-settings/regenerate-token", response_model=McpSettingsResponse)
def regenerate_mcp_token(db: Session = Depends(get_db)) -> McpSettingsResponse:
    """Replace the token. The old one is rejected immediately."""
    return _response(db, mcp_token.regenerate_token(db))
