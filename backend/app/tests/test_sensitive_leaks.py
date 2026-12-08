"""Sensitive-note leak guard.

A sensitive note shows its title only. This test creates one with unique marker strings in its text and
location, links an activity, a person, a customer and a tag to it, then calls EVERY read endpoint
(REST GET routes and MCP tools that only read) and fails when a marker shows up in a response.

A new endpoint or tool that returns note content is therefore caught automatically. An endpoint that
legitimately returns the content (the owner's own note view, edit and export paths) must be listed in
``REST_ALLOWED`` / ``MCP_ALLOWED`` with a reason; the central rule lives in ``app/services/note_redaction.py``.
"""
import os
import re
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_sensitive_leaks.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.routing import APIRoute  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem, ActionItemNote  # noqa: E402
from app.models.customer import Customer  # noqa: E402
from app.models.note import Note, NoteAssignment, NoteTag  # noqa: E402
from app.models.person import Person  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app, raise_server_exceptions=False)

MARKER = "ZQXLEAKMARKER7731"          # in the note text
LOCATION_MARKER = "ZQXLEAKPLACE9942"  # in the note's location address
MARKERS = (MARKER, LOCATION_MARKER)

# Endpoints that return the note text to its owner on purpose. Every entry needs a reason.
REST_ALLOWED = {
    "/api/notes/{note_id}": "the note view/editor the owner opens in the UI (is_sensitive is shown as a lock)",
    "/api/accounts/{account_id}/notes": "the account's note list in the UI; the UI masks sensitive text itself",
    "/api/notes/recent/latest": "opens the latest note in the UI",
    "/api/notes/{note_id}/versions": "version history of the note's own editor",
    "/api/notes/{note_id}/versions/compare": "diff view of the note's own editor",
    "/api/notes/{note_id}/versions/{version_number}": "restore preview of the note's own editor",
    "/api/persons/{person_id}/notes": "the person's note list in the UI",
    "/api/database/sqlite/table/{table_name}": "database browser (admin screen) shows raw rows",
    "/api/database/sqlite/table/{table_name}/export": "database browser (admin screen) raw export",
    "/api/database/sqlite/blob/{table_name}/{row_id}/{column_name}": "database browser (admin screen) raw cell",
    "/api/database/sqlite/blob-preview/{table_name}/{row_id}/{column_name}": "database browser (admin screen) raw cell",
}
MCP_ALLOWED: dict = {}

IDS: dict = {}


def _setup():
    db = SessionLocal()
    account = Account(name="Leak Test Account")
    db.add(account)
    db.flush()
    person = Person(name="Pat Leakless")
    customer = Customer(name="Casey Contact")
    db.add_all([person, customer])
    db.flush()
    open_note = Note(account_id=account.id, title="Open note", content="Plain note text about onboarding.", meeting_type="customer")
    secret = Note(
        account_id=account.id, title="Secret note title", content=f"Budget details {MARKER} and more words", is_sensitive=True,
        meeting_type="customer", location_address=f"{LOCATION_MARKER} street 1", location_city="Berlin",
    )
    db.add_all([open_note, secret])
    db.flush()
    secret.assigned_customers = [customer]
    db.add(NoteAssignment(note_id=secret.id, person_id=person.id))
    db.add(NoteTag(note_id=secret.id, tag_name="confidential"))
    item = ActionItem(account_id=account.id, title="Follow up the secret note", status="open")
    db.add(item)
    db.flush()
    db.add(ActionItemNote(action_item_id=item.id, note_id=secret.id))
    db.commit()
    IDS.update(
        account_id=account.id, note_id=secret.id, person_id=person.id, customer_id=customer.id, activity_id=item.id,
        action_item_id=item.id, item_id=item.id, version_number=1, table_name="notes", row_id=secret.id, column_name="content",
        log_type="backend",
    )
    db.close()


_setup()


def _leaks(text: str) -> bool:
    return any(m in text for m in MARKERS)


def _rest_get_routes():
    for route in app.routes:
        if isinstance(route, APIRoute) and "GET" in route.methods and route.path.startswith("/api/"):
            yield route


QUERIES = {
    "/api/search": [f"?query={w}&include_private=true" for w in ("budget", "details", "Secret", MARKER, "confidential")],
    "/api/manager-report/data": ["?start_date=2000-01-01&end_date=2099-12-31&include_archived=true&include_private=true"],
    "/api/statistics/products/notes": ["?product=Budget&include_private=true"],
    "/api/review/week": ["?include_private=true&weeks=4&start=2000-01-03", "?include_private=true"],
    "/api/accounts/{account_id}/changes": ["?days=3650"],
    "/api/notes/{note_id}/versions/compare": ["?from_version=1&to_version=1&v1=1&v2=1"],
}


def test_no_rest_get_endpoint_leaks_a_sensitive_note():
    leaks = []
    for route in _rest_get_routes():
        if route.path.endswith("/stream"):  # endless event streams
            continue
        path = re.sub(r"\{(\w+?)(?::\w+)?\}", lambda m: str(IDS.get(m.group(1), 1)), route.path)
        for q in QUERIES.get(route.path, ["", "?include_private=true&include_archived=true&limit=100"]):
            r = client.get(path + q)
            if _leaks(r.text) and route.path not in REST_ALLOWED:
                leaks.append(f"{route.path}{q[:50]}")
    assert not leaks, (
        f"REST endpoints return the text of a sensitive note: {sorted(set(leaks))}. Use app/services/note_redaction.py "
        "for the note fields, or list the endpoint in REST_ALLOWED with a reason."
    )


def _tool_args(tool) -> dict:
    schema = tool["inputSchema"]
    props = schema.get("properties", {})
    values = {
        "account_id": IDS["account_id"], "note_id": IDS["note_id"], "person_id": IDS["person_id"], "customer_id": IDS["customer_id"],
        "start_date": "2000-01-01", "end_date": "2099-12-31", "query": "budget", "kind": "note", "title": "Secret note title",
        "content": f"Budget details {MARKER}", "name": "Pat Leakless", "link": "https://example.com/x", "slug": "x", "skill": "x",
        "question": "budget", "prompt_id": "x", "message": "x", "note_ids": [IDS["note_id"]], "product": "Budget",
        "activity_id": IDS["activity_id"], "keys": [], "source_note_id": IDS["note_id"], "target_note_id": IDS["note_id"],
    }
    args = {k: v for k, v in values.items() if k in props}
    for k in schema.get("required", []):
        args.setdefault(k, values.get(k, 1))
    if "include_private" in props:
        args["include_private"] = True
    if "include_archived" in props:
        args["include_archived"] = True
    if "limit" in props:
        args["limit"] = 100
    return args


def _call(name: str, args: dict) -> str:
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})
    return r.text


READ_TOOLS = [t for t in mcp_api.TOOLS if mcp_api._tool_kind(t["name"]) == "read"]


def test_no_mcp_read_tool_leaks_a_sensitive_note():
    leaks = []
    for tool in READ_TOOLS:
        if tool["name"] in MCP_ALLOWED:
            continue
        if _leaks(_call(tool["name"], _tool_args(tool))):
            leaks.append(tool["name"])
    assert not leaks, f"MCP tools return the text of a sensitive note: {leaks}. Use app/services/note_redaction.py."


def test_mcp_note_tools_withhold_sensitive_text_but_keep_the_title():
    for name, args in (
        ("bublex_get_note", {"note_id": IDS["note_id"]}),
        ("bublex_list_notes", {"account_id": IDS["account_id"]}),
        ("bublex_search_notes", {"query": "budget"}),
        ("bublex_search_notes", {"query": "budget", "search_type": "fulltext"}),
    ):
        text = _call(name, args)
        assert not _leaks(text), name
    assert "Secret note title" in _call("bublex_list_notes", {"account_id": IDS["account_id"]})


def test_mcp_write_tools_do_not_echo_sensitive_text():
    """Tools that change data answer with the changed row: a sensitive note is never echoed back with its text."""
    for name, args in (
        ("bublex_update_note", {"note_id": IDS["note_id"], "tags": ["confidential"]}),
        ("bublex_merge_notes", {"note_ids": [IDS["note_id"], IDS["note_id"]], "dry_run": True}),
        ("bublex_export_account", {"account_id": IDS["account_id"], "include_attachments": False}),
        ("bublex_stack_note", {"note_id": IDS["note_id"], "under_note_id": IDS["note_id"]}),
        ("bublex_create_note_link", {"source_note_id": IDS["note_id"], "target_note_id": IDS["note_id"]}),
    ):
        assert not _leaks(_call(name, args)), name


def test_calendar_exports_withhold_sensitive_text():
    for path in (f"/api/calendar/notes/{IDS['note_id']}.ics", "/api/calendar/feed.ics?include_private=true"):
        assert not _leaks(client.get(path).text), path


def test_allow_lists_are_not_stale():
    routes = {r.path for r in _rest_get_routes()}
    assert set(REST_ALLOWED) <= routes, set(REST_ALLOWED) - routes
    assert set(MCP_ALLOWED) <= {t["name"] for t in mcp_api.TOOLS}
