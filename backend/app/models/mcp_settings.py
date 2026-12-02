"""
MCP Settings Model
==================

Single-row table (``id = 1``) that holds the bearer token MCP clients must send to ``/mcp`` (BL-001).

Fields:
    - token: the current bearer token (``syn_`` + 43 urlsafe characters, 32 random bytes). It is created
      the first time it is needed and replaced only when the user presses "Regenerate token".
    - created_at: when the first token was created
    - regenerated_at: when the user last regenerated it (``NULL`` = never)

The token is stored in clear text on purpose: Settings -> MCP has to show it again and the copy-ready
client snippets contain it. It is a local-machine secret, like the backup passphrase file; it is never
returned by an MCP tool and never written to the logs.

Related Files:
    - app/services/mcp_token.py: create, verify and regenerate
    - app/api/mcp_settings.py: ``GET /api/mcp-settings``, ``POST /api/mcp-settings/regenerate-token``
    - app/middleware/request_guard.py: enforces the token on ``/mcp``
    - app/migrations/scripts/m0021_mcp_token.py: creates the table on upgraded databases
"""
from sqlalchemy import Column, DateTime, Integer, String, func

from app.database import Base


class McpSettings(Base):
    """The one MCP bearer token."""

    __tablename__ = "mcp_settings"

    id = Column(Integer, primary_key=True)
    token = Column(String(128), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    regenerated_at = Column(DateTime(timezone=True), nullable=True)
