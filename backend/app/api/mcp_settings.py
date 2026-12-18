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
    GET  /api/mcp-settings/tools              - The tools turned off by hand (Settings → MCP → Tools):
                                                ``{off: [names], required: [names], customized}``. ``required`` can
                                                never be turned off. Every other tool is offered unless a feature
                                                switch hides it.
    PUT  /api/mcp-settings/tools              - ``{off: [names]}`` replaces the choice; ``{off: []}`` is "Reset to
                                                default". 422 for an unknown tool or a required one. Takes effect at
                                                once for tools/list, tools/call (a call to a tool that is off is
                                                refused), every toolset (``?toolset=`` narrows the choice further) and
                                                the AI Bubbler. Old ``synaptik_*`` names are accepted.

Security notes:
    - These endpoints are NOT available as MCP tools (an assistant must not read or rotate the key it is
      authenticated with, nor change which tools it is offered); see ``NOT_EXPOSED['mcp-settings']`` in
      tests/test_mcp_parity.py.
    - The Origin/Host rules in app/middleware/request_guard.py apply: a foreign web page cannot call
      ``regenerate-token`` (403) nor read the token.

Related Files:
    - app/services/mcp_token.py: token creation, comparison, regeneration
    - app/api/mcp_features.py: the tools turned off by hand (``deselected_tools``, ``REQUIRED_TOOLS``)
    - app/models/mcp_settings.py: ``mcp_settings`` table
    - frontend/src/services/api/mcp.api.ts, components/settings/sections/McpSection.tsx
"""
from datetime import datetime
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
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


class McpToolSelection(BaseModel):
    off: List[str] = Field(default_factory=list, description="Tools turned off by hand: not offered, calls refused.")
    required: List[str] = Field(default_factory=list, description="Tools every assistant needs; they cannot be turned off.")
    customized: bool = Field(False, description="True when at least one tool is turned off by hand.")


class McpToolSelectionUpdate(BaseModel):
    off: List[str] = Field(default_factory=list, max_length=1000)


def _selection(off) -> McpToolSelection:
    from app.api import mcp_features

    off = sorted(off)
    return McpToolSelection(off=off, required=list(mcp_features.REQUIRED_TOOLS), customized=bool(off))


@router.get("/mcp-settings/tools", response_model=McpToolSelection)
def get_mcp_tool_selection(db: Session = Depends(get_db)) -> McpToolSelection:
    """Which tools are turned off by hand in Settings → MCP → Tools."""
    from app.api import mcp_features

    return _selection(mcp_features.deselected_tools(db))


@router.put("/mcp-settings/tools", response_model=McpToolSelection)
def put_mcp_tool_selection(body: McpToolSelectionUpdate, db: Session = Depends(get_db)) -> McpToolSelection:
    """Replace the tools turned off by hand; an empty list offers every tool again."""
    from app.api import mcp_features

    try:
        return _selection(mcp_features.set_deselected_tools(db, body.off))
    except mcp_features.ToolSelectionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
