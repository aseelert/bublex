"""
0021 — MCP token table
======================

Adds ``mcp_settings`` (BL-001): one row holding the bearer token that MCP clients send to ``/mcp``.

Purely additive: no existing table or row is touched. The table is created empty on purpose; the
token itself is generated the first time something needs it (Settings -> MCP, or the first call to
``/mcp``) and then stays the same until the user presses "Regenerate token", also across restarts and
upgrades. Idempotent: an existing table (and its token) is left alone, fresh installs get the table
from the model.
"""
from app.migrations.base import Migration


def up(conn) -> None:
    from app.models.mcp_settings import McpSettings

    McpSettings.__table__.create(bind=conn, checkfirst=True)


MIGRATION = Migration(
    id="0021_mcp_token",
    description="Add the mcp_settings table (persistent bearer token for the /mcp endpoint)",
    up=up,
)
