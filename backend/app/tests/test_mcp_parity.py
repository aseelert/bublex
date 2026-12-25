"""MCP parity guard.

Anything a user can read or do in the UI must be reachable through an MCP tool (see CLAUDE.md).
This test fails when a REST resource (router tag) exists that is neither covered by MCP tools
nor consciously listed as not exposed, so a new feature cannot silently skip the MCP surface.
"""
import os
import sys
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_mcp_parity.db')}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.api import mcp as mcp_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()

TOOLS = {t["name"].removeprefix("bublex_") for t in mcp_api.TOOLS}

# REST router tag -> (MCP entity, verbs the tools must provide)
CRUD = ("list", "create", "update", "delete")
COVERED = {
    "accounts": ("account", CRUD),
    "notes": ("note", ("create", "update", "delete", "get")),
    "persons": ("person", ("create", "update", "delete")),
    "customers": ("customer", CRUD),
    "action-items": ("action_item", CRUD),
    "recurring-action-items": ("recurring_action_item", CRUD),
    "clusters": ("cluster", CRUD),
    "roles": ("role", CRUD),
    "product-highlights": ("product_highlight", CRUD),
    "opportunities": ("opportunity", CRUD),
    "note-links": ("note_link", ("list", "create", "delete")),
    "note-templates": ("note_template", CRUD),
    "saved-views": ("saved_view", CRUD),
    "goals": ("goal", CRUD),
}
# Covered by a differently named read tool.
SINGLE_TOOL = {"search": "search_notes", "manager-report": "get_manager_report_data", "activity-settings": "get_auto_archive_status", "index-health": "get_index_health", "email-capture": "import_email", "duplicates": "check_duplicates", "voice": "get_voice_status", "calendar": "export_ics", "notifications": "get_notifications", "account-export": "export_account", "share": "export_share", "personal-sources": "get_personal_sources", "linkedin": "list_linkedin_contacts", "cleanup": "get_cleanup", "week-review": "get_week_review", "archive": "archive", "attachment-storage": "get_attachment_storage", "webhooks": "list_webhooks", "history": "get_history", "merge": "merge_records", "data-export": "export_data", "import": "import_csv", "sponsor": "get_sponsorship", "review-deck": "create_review_deck", "contacts-import": "import_contacts", "task-sync": "sync_tasks", "chat-capture": "create_note_from_chat", "company-search": "search_company_pages", "notebook": "create_notebook_sources"}

# Deliberately not exposed through MCP. Add a reason; do not add a tag just to silence the test.
NOT_EXPOSED = {
    "microsoft-signin": "signing in to an account is for the person at the screen; an assistant never handles sign-ins",
    "shortcuts": "for Apple Shortcuts and Siri; bublex_create_note, bublex_create_action_item and bublex_list_action_items do the same",
    "agent": "the agent chat is itself a client of the MCP tools (in-process), not a data resource",
    "ai": "interactive chat/summary calls run in the UI against local Ollama",
    "user-preferences": "per-user UI state",
    "images": "binary uploads are not suited to MCP",
    "ai-settings": "model and prompt configuration is admin only; the per-feature provider routes (feature-models) and the search index model (embeddings, with its API key) are provider configuration and stay out of MCP; bublex_get_index_health shows which model makes the vectors",
    "prompts": "prompt library is admin configuration",
    "debug": "diagnostics",
    "database": "database administration",
    "backup-settings": "admin scheduler settings, restore and encryption keys; only the read-only bublex_list_backups is exposed, restoring replaces the database and stays a person's decision in the UI",
    "starter": "loading a starter database or restoring an existing backup (first start, also an uploaded file) replaces an empty installation; a person decides that in the UI (it is a restore, which stays out of MCP)",
    "setup": "where the database and the backups live, and moving them, is a person's decision in the UI (bublex_get_storage_info shows the result)",
    "filesystem": "server filesystem browser for the UI",
    "statistics": "dashboard aggregates, the overview tools cover the questions",
    "user-activity": "UI telemetry",
    "note-versions": "restore is a UI action; MCP note edits create versions themselves",
    "mcp": "MCP status endpoint",
    "mcp-settings": "the MCP bearer token and its regeneration: an assistant must never read or rotate the key it authenticates with (BL-001); the tools turned off by hand (/mcp-settings/tools): an assistant must not change which tools it is offered",
    "admin": "feature flags and migrations are admin only",
    "auth": "login, password, sessions, script tokens and recovery codes: an assistant must never read or change who can log in",
    "purge-content": "POST /accounts/{id}/purge-content permanently deletes the content of an archived account; destructive, UI only with the typed account name (bublex_archive, bublex_restore and bublex_get_account_impact are exposed)",
}


def _router_tags():
    tags = set()
    for route in app.routes:
        tags.update(getattr(route, "tags", None) or [])
    return tags


def test_every_rest_resource_is_decided_for_mcp():
    known = set(COVERED) | set(SINGLE_TOOL) | set(NOT_EXPOSED)
    undecided = sorted(_router_tags() - known)
    assert not undecided, (
        f"REST resources without an MCP decision: {undecided}. Add MCP tools for them "
        "(backend/app/api/mcp*.py) and list them in COVERED, or add them to NOT_EXPOSED with a reason."
    )


def test_merge_and_csv_tools_exist():
    assert {"merge_records", "find_merge_candidates", "export_data", "preview_csv_import", "import_csv"} <= TOOLS


def test_note_lineage_endpoint_has_its_mcp_tool():
    assert "get_note_lineage" in TOOLS  # GET /api/notes/{id}/lineage


def test_covered_resources_have_their_mcp_tools():
    missing = [
        f"{verb}_{entity}" if verb != "list" else f"list_{entity}s"
        for entity, verbs in COVERED.values()
        for verb in verbs
        if not any(t == f"{verb}_{entity}" or t.startswith(f"{verb}_{entity}") or t == f"{verb}_{_plural(entity)}" for t in TOOLS)
    ]
    assert not missing, f"missing MCP tools: {missing}"
    for tool in SINGLE_TOOL.values():
        assert tool in TOOLS, tool


def _plural(entity: str) -> str:
    return {"person": "people", "opportunity": "opportunities"}.get(entity, entity + "s")


def test_index_health_tools_work_over_mcp():
    from fastapi.testclient import TestClient

    c = TestClient(app)

    def call(name, arguments=None):
        r = c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
        assert r.status_code == 200, r.text
        assert "error" not in r.json(), r.json()
        return r.json()["result"]["structuredContent"]

    health = call("bublex_get_index_health")
    assert {"total_notes", "indexed", "pending", "failed", "unindexed"} <= set(health)
    assert isinstance(call("bublex_reindex_notes", {"scope": "failed"}), dict)


def test_backups_are_readable_but_not_restorable_over_mcp():
    assert "list_backups" in TOOLS
    assert not [t for t in TOOLS if "restore_backup" in t or "restore_database" in t or "backup_key" in t or "passphrase" in t], (
        "restoring a backup and the encryption key stay out of MCP (see NOT_EXPOSED['backup-settings'])"
    )


def test_every_personal_sources_endpoint_has_a_tool_or_a_reason():
    from app.api import mcp_personal_sources as ps

    routes = {f"{m} {r.path.removeprefix('/api')}" for r in app.routes if "personal-sources" in (getattr(r, "tags", None) or [])
              for m in getattr(r, "methods", set()) - {"HEAD", "OPTIONS"}}
    reasons = {k.split(" (")[0].split("?")[0] for k in ps.ENDPOINTS_NOT_IN_MCP}
    assert len(routes) >= 15
    missing = routes - set(ps.ENDPOINT_TOOLS) - reasons
    assert not missing, f"personal-sources endpoints without an MCP tool or a reason: {sorted(missing)}"
    assert set(ps.ENDPOINT_TOOLS.values()) <= TOOLS


def test_every_linkedin_endpoint_has_a_tool():
    from app.api import mcp_linkedin as li

    routes = {f"{m} {r.path.removeprefix('/api')}" for r in app.routes if "linkedin" in (getattr(r, "tags", None) or [])
              for m in getattr(r, "methods", set()) - {"HEAD", "OPTIONS"}}
    assert len(routes) >= 10
    missing = routes - set(li.ENDPOINT_TOOLS)
    assert not missing, f"linkedin endpoints without an MCP tool: {sorted(missing)}"
    assert set(li.ENDPOINT_TOOLS.values()) <= {t["name"] for t in li.LINKEDIN_TOOLS}


def test_formatting_guide_is_readable_over_mcp():
    # Not a REST resource: the guide for notes and activities lives in services/content_guidelines.py
    assert "get_formatting_guide" in TOOLS


def test_archive_tools_exist_and_purge_content_does_not():
    assert {"archive", "restore", "get_account_impact"} <= TOOLS
    assert not [t for t in TOOLS if "purge" in t]


def test_every_webhook_endpoint_has_a_tool_or_a_reason():
    from app.api import mcp_webhooks as wh

    routes = {f"{m} {r.path.removeprefix('/api')}" for r in app.routes if "webhooks" in (getattr(r, "tags", None) or [])
              for m in getattr(r, "methods", set()) - {"HEAD", "OPTIONS"}}
    assert len(routes) >= 6
    missing = routes - set(wh.ENDPOINT_TOOLS) - set(wh.ENDPOINTS_NOT_IN_MCP)
    assert not missing, f"webhook endpoints without an MCP tool or a reason: {sorted(missing)}"
    assert {t.removeprefix("bublex_") for t in wh.ENDPOINT_TOOLS.values()} <= TOOLS


def test_every_list_tool_uses_the_common_envelope_and_is_annotated():
    """A new bublex_list_* tool must be registered in mcp_common.LIST_KEYS (one {items,total,has_more,next_skip} shape)."""
    from app.api import mcp_common

    listed = {t["name"] for t in mcp_api.TOOLS if t["name"].startswith("bublex_list_")}
    assert listed <= set(mcp_common.LIST_KEYS), f"list tools without the common envelope: {sorted(listed - set(mcp_common.LIST_KEYS))}"
    for tool in mcp_api._listed_tools():
        assert {"readOnlyHint", "destructiveHint"} <= set(tool["annotations"]), tool["name"]


def test_bulk_tools_exist():
    assert {"bulk_update_notes", "bulk_update_action_items"} <= TOOLS


def test_every_goal_endpoint_has_a_tool():
    from app.api import mcp_goals as mg

    routes = {f"{m} {r.path.removeprefix('/api')}" for r in app.routes if "goals" in (getattr(r, "tags", None) or [])
              for m in getattr(r, "methods", set()) - {"HEAD", "OPTIONS"}}
    assert len(routes) >= 18
    missing = routes - set(mg.ENDPOINT_TOOLS) - set(mg.ENDPOINTS_NOT_IN_MCP)
    assert not missing, f"goal endpoints without an MCP tool or a reason: {sorted(missing)}"
    assert {t.removeprefix("bublex_") for t in mg.ENDPOINT_TOOLS.values()} <= TOOLS
