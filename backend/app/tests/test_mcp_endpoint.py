import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_mcp_regression.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402


init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


def _rpc(method: str, params: dict | None = None, request_id: int = 1):
    response = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}},
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert "error" not in payload, payload
    return payload["result"]


def _call_tool(name: str, arguments: dict | None = None, request_id: int = 10):
    result = _rpc(
        "tools/call",
        {"name": name, "arguments": arguments or {}},
        request_id=request_id,
    )
    return result["structuredContent"]


def _call_tool_failure(name: str, arguments: dict | None = None, request_id: int = 30) -> str:
    """A failing tool is a normal result with isError true; returns its message."""
    result = _rpc("tools/call", {"name": name, "arguments": arguments or {}}, request_id=request_id)
    assert result["isError"] is True, result
    assert "structuredContent" not in result
    return result["content"][0]["text"]


def _call_tool_error(name: str, arguments: dict | None = None, request_id: int = 20):
    response = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": request_id,
            "method": "tools/call",
            "params": {"name": name, "arguments": arguments or {}},
        },
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert "error" in payload, payload
    return payload["error"]


def test_mcp_initializes_and_lists_bublex_tools():
    initialized = _rpc("initialize", request_id=1)
    assert initialized["serverInfo"]["name"] == "bublex"
    assert initialized["capabilities"]["tools"]["listChanged"] is False

    tools = _rpc("tools/list", request_id=2)["tools"]
    tool_names = {tool["name"] for tool in tools}

    assert "bublex_list_accounts" in tool_names
    assert "bublex_create_note" in tool_names
    assert "bublex_create_action_item" in tool_names
    assert "bublex_get_manager_report_data" in tool_names
    assert "bublex_delete_note" in tool_names
    assert "bublex_delete_action_item" in tool_names
    assert "bublex_delete_account" in tool_names
    assert "bublex_delete_person" in tool_names
    assert "bublex_delete_customer" in tool_names
    assert "bublex_delete_tag" in tool_names


def test_mcp_can_create_read_search_and_link_core_records():
    account = _call_tool(
        "bublex_create_account",
        {"name": "MCP Smoke Account", "regional_zuordnung": "Berlin"},
        request_id=3,
    )["account"]

    note = _call_tool(
        "bublex_create_note",
        {
            "account_id": account["id"],
            "title": "MCP platform validation",
            "content": "Validate Bublex MCP through local JSON-RPC tooling.",
            "tags": ["mcp", "validation"],
        },
        request_id=4,
    )["note"]

    action_item = _call_tool(
        "bublex_create_action_item",
        {
            "account_id": account["id"],
            "title": "Document MCP smoke validation",
            "note_ids": [note["id"]],
            "status": "open",
        },
        request_id=5,
    )["action_item"]

    fetched_note = _call_tool("bublex_get_note", {"note_id": note["id"]}, request_id=6)["note"]
    search_results = _call_tool("bublex_search_notes", {"query": "JSON-RPC", "limit": 5}, request_id=7)["items"]
    action_items = _call_tool(
        "bublex_list_action_items",
        {"account_id": account["id"], "note_id": note["id"]},
        request_id=8,
    )["items"]
    report = _call_tool(
        "bublex_get_manager_report_data",
        {"start_date": "2000-01-01", "end_date": "2099-12-31", "account_ids": [account["id"]]},
        request_id=9,
    )["report"]

    assert fetched_note["title"] == "MCP platform validation"
    assert fetched_note["account_name"] == "MCP Smoke Account"
    assert fetched_note["tags"] == ["mcp", "validation"]
    assert [result["id"] for result in search_results] == [note["id"]]
    assert action_items[0]["id"] == action_item["id"]
    assert action_items[0]["note_ids"] == [note["id"]]
    assert report["summary"]["accounts_count"] == 1
    assert report["summary"]["total_notes"] == 1


def test_mcp_returns_json_rpc_error_for_unknown_tool():
    response = client.post(
        "/mcp",
        json={
            "jsonrpc": "2.0",
            "id": 99,
            "method": "tools/call",
            "params": {"name": "bublex_delete_everything", "arguments": {}},
        },
    )

    assert response.status_code == 200
    payload = response.json()
    assert payload["error"]["code"] == -32602
    assert "Unknown tool" in payload["error"]["message"]


def test_mcp_can_delete_allowed_records_and_global_tags():
    account = _call_tool(
        "bublex_create_account",
        {"name": "MCP Delete Account"},
        request_id=100,
    )["account"]
    note = _call_tool(
        "bublex_create_note",
        {
            "account_id": account["id"],
            "title": "Delete me through MCP",
            "content": "Temporary note for delete validation.",
            "tags": ["delete-me", "keep-me"],
        },
        request_id=101,
    )["note"]
    action_item = _call_tool(
        "bublex_create_action_item",
        {"account_id": account["id"], "title": "Delete action through MCP", "note_ids": [note["id"]]},
        request_id=102,
    )["action_item"]
    person_id = client.post("/api/persons", json={"name": "Delete Person"}).json()["id"]
    customer_id = client.post("/api/customers", json={"name": "Delete Customer"}).json()["id"]

    tag_delete = _call_tool("bublex_delete_tag", {"tag_name": "delete-me"}, request_id=103)
    note_after_tag_delete = _call_tool("bublex_get_note", {"note_id": note["id"]}, request_id=104)["note"]

    action_delete = _call_tool(
        "bublex_delete_action_item",
        {"action_item_id": action_item["id"]},
        request_id=105,
    )
    note_delete = _call_tool("bublex_delete_note", {"note_id": note["id"]}, request_id=106)
    person_delete = _call_tool("bublex_delete_person", {"person_id": person_id}, request_id=107)
    customer_delete = _call_tool("bublex_delete_customer", {"customer_id": customer_id}, request_id=108)
    account_delete = _call_tool("bublex_delete_account", {"account_id": account["id"]}, request_id=109)

    assert tag_delete["note_tags_deleted"] == 1
    assert note_after_tag_delete["tags"] == ["keep-me"]
    assert action_delete["deleted"] is True
    assert note_delete["deleted"] is True
    assert person_delete["deleted"] is True
    assert customer_delete["deleted"] is True
    assert account_delete["deleted"] is True

    assert _call_tool(
        "bublex_list_action_items",
        {"account_id": account["id"], "note_id": note["id"]},
        request_id=110,
    )["items"] == []
    assert "not found" in _call_tool_failure("bublex_get_note", {"note_id": note["id"]}, request_id=111)
    assert "not found" in _call_tool_failure("bublex_get_account", {"account_id": account["id"]}, request_id=112)
    assert client.get(f"/api/persons/{person_id}").status_code == 404
    assert client.get(f"/api/customers/{customer_id}").status_code == 404


def test_mcp_notification_returns_202_without_body():
    response = client.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"})
    assert response.status_code == 202
    assert response.content == b""


def test_mcp_get_event_stream_is_not_offered():
    assert client.get("/mcp", headers={"Accept": "text/event-stream"}).status_code == 405
    # Plain GET still returns the human-readable metadata.
    assert client.get("/mcp").json()["name"] == "bublex"


def test_mcp_initialize_negotiates_protocol_version():
    assert _rpc("initialize", {"protocolVersion": "2025-06-18"})["protocolVersion"] == "2025-06-18"
    assert _rpc("initialize", {"protocolVersion": "1999-01-01"})["protocolVersion"] == "2025-06-18"


def test_mcp_status_reports_running_and_tool_kinds():
    from app.config import API_V1_PREFIX

    body = client.get(f"{API_V1_PREFIX}/mcp/status").json()
    assert body["running"] is True
    assert body["endpoint"].endswith("/mcp")
    kinds = {tool["name"]: tool["kind"] for tool in body["tools"]}
    assert kinds["bublex_search_notes"] == "read"
    assert kinds["bublex_create_note"] == "write"
    assert kinds["bublex_delete_note"] == "delete"


# ---------------------------------------------------------------------------
# Relationship-aware overview tools
# ---------------------------------------------------------------------------


_OVERVIEW_IDS: dict = {}


def _seed_overview_data():
    """Two accounts, four people (two share a first name), customers, notes and activities.

    Seeded once per test session; every overview test reads the same fixture.
    """
    if _OVERVIEW_IDS:
        return _OVERVIEW_IDS
    from datetime import date, timedelta

    from app.database import SessionLocal
    from app.models.account import Account
    from app.models.action_item import ActionItem, ActionItemPerson, ActionItemStatus
    from app.models.customer import Customer
    from app.models.note import Note, NoteAssignment
    from app.models.person import Person

    db = SessionLocal()
    try:
        zora = Person(name="Zora Haupt", role_type="Seller")
        zorro = Person(name="Zorro Hümpel", role_type="Architect")
        zoraida = Person(name="Zoraida Nord", role_type="Seller")
        anna = Person(name="Anna Zeta", role_type="Seller")
        acme = Account(name="Overview Acme")
        globex = Account(name="Overview Globex")
        acme.assigned_persons = [zora, zorro]
        globex.assigned_persons = [zora, anna]
        contact = Customer(name="Carla Contact", title="CIO", email="carla@example.com")
        acme.assigned_customers = [contact]
        db.add_all([zora, zorro, zoraida, anna, acme, globex, contact])
        db.flush()

        def note(account, title, content, people, days_ago, sensitive=False, customers=()):
            n = Note(account_id=account.id, title=title, content=content, is_sensitive=sensitive, position=0)
            db.add(n)
            db.flush()
            n.updated_at = __import__("datetime").datetime.utcnow() - timedelta(days=days_ago)
            for person in people:
                db.add(NoteAssignment(note_id=n.id, person_id=person.id))
            n.assigned_customers = list(customers)
            return n

        note(acme, "Zora older note", "older **content**", [zora], 10)
        note(globex, "Zora newest note", "newest content", [zora], 1)
        note(acme, "Secret note", "TOP SECRET DETAILS", [zora], 5, sensitive=True)
        note(acme, "Acme only note", "no zora here", [zorro], 2, customers=[contact])

        def item(account, title, status, due, owners):
            it = ActionItem(account_id=account.id, title=title, status=status, due_date=due, position=0)
            db.add(it)
            db.flush()
            for person in owners:
                db.add(ActionItemPerson(action_item_id=it.id, person_id=person.id))
            return it

        today = date.today()
        item(acme, "Zora done long ago", ActionItemStatus.COMPLETED, today - timedelta(days=30), [zora])
        item(acme, "Zora overdue", ActionItemStatus.OPEN, today - timedelta(days=3), [zora])
        item(globex, "Zora soon", ActionItemStatus.IN_PROGRESS, today + timedelta(days=2), [zora])
        item(acme, "Nobody owns this", ActionItemStatus.OPEN, today - timedelta(days=1), [])
        db.commit()
        _OVERVIEW_IDS.update(zora=zora.id, zorro=zorro.id, acme=acme.id, globex=globex.id, contact=contact.id)
        return _OVERVIEW_IDS
    finally:
        db.close()


def test_mcp_overview_tools_are_listed_first_and_marked_read_only():
    from app.config import API_V1_PREFIX

    names = [tool["name"] for tool in _rpc("tools/list")["tools"]]
    assert names[:4] == [
        "bublex_find",
        "bublex_get_person_overview",
        "bublex_get_account_overview",
        "bublex_get_customer_overview",
    ]
    kinds = {t["name"]: t["kind"] for t in client.get(f"{API_V1_PREFIX}/mcp/status").json()["tools"]}
    assert all(kinds[name] == "read" for name in names[:4])


def test_mcp_find_matches_names_ignoring_case_accents_and_keeps_best_tier():
    ids = _seed_overview_data()

    found = _call_tool("bublex_find", {"query": "zora", "types": ["people"]})
    assert [p["name"] for p in found["people"]] == ["Zora Haupt", "Zoraida Nord"] or found["people"][0]["name"] == "Zora Haupt"
    # "hum" is a prefix of "Hümpel" once accents are folded; "huempel" works via German transliteration.
    for query in ("humpel", "huempel", "ZORRO"):
        assert _call_tool("bublex_find", {"query": query, "types": ["people"]})["people"][0]["id"] == ids["zorro"]

    everything = _call_tool("bublex_find", {"query": "overview acme"})
    assert [a["id"] for a in everything["accounts"]] == [ids["acme"]]
    assert any(n["title"] == "Acme only note" for n in _call_tool("bublex_find", {"query": "acme only", "types": ["notes"]})["notes"])


def test_mcp_person_overview_answers_latest_notes_and_activities_in_one_call():
    ids = _seed_overview_data()

    result = _call_tool("bublex_get_person_overview", {"names": ["zora haupt"]})
    match = result["results"][0]["matches"][0]
    assert match["person"]["id"] == ids["zora"]
    assert [a["name"] for a in match["accounts"]] == ["Overview Acme", "Overview Globex"]
    assert match["counts"]["accounts"] == 2
    assert match["counts"]["notes_assigned"] == 3
    assert match["counts"]["activities"] == {"open": 1, "in_progress": 1, "completed": 1, "cancelled": 0, "total": 3}

    # Newest first, and only notes this person is assigned to.
    assert [n["title"] for n in match["latest_notes"]] == ["Zora newest note", "Secret note", "Zora older note"]
    # Open work first (soonest due first), closed items after.
    assert [a["title"] for a in match["activities"]] == ["Zora overdue", "Zora soon", "Zora done long ago"]
    assert match["activities"][0]["overdue"] is True
    assert match["activities"][1]["overdue"] is False

    # Sensitive content never leaks through compact views.
    secret = next(n for n in match["latest_notes"] if n["title"] == "Secret note")
    assert secret["is_sensitive"] is True and secret["preview"] is None
    assert "TOP SECRET" not in str(result)
    assert "**" not in next(n for n in match["latest_notes"] if n["title"] == "Zora older note")["preview"]


def test_mcp_person_overview_limits_ambiguity_and_account_notes():
    ids = _seed_overview_data()

    ambiguous = _call_tool("bublex_get_person_overview", {"names": ["zor"]})
    names = {m["person"]["name"] for m in ambiguous["results"][0]["matches"]}
    assert {"Zora Haupt", "Zorro Hümpel", "Zoraida Nord"} <= names
    assert "person_ids" in ambiguous["hint"]

    narrowed = _call_tool("bublex_get_person_overview", {"person_ids": [ids["zorro"]], "include_account_notes": True})
    entry = narrowed["results"][0]["matches"][0]
    assert [n["title"] for n in entry["latest_notes"]] == ["Acme only note"]
    # Notes on Zorro's account that he is not assigned to appear separately.
    assert {n["title"] for n in entry["latest_account_notes"]} >= {"Zora older note", "Secret note"}

    nobody = _call_tool("bublex_get_person_overview", {"names": ["nobody-by-that-name"]})
    assert nobody["results"][0]["matches"] == [] and "No people found" in nobody["hint"]
    assert "Provide names" in _call_tool_failure("bublex_get_person_overview", {})


def test_mcp_account_and_customer_overview_bundle_relationships():
    ids = _seed_overview_data()

    overview = _call_tool("bublex_get_account_overview", {"name": "overview acme"})
    assert overview["account"]["id"] == ids["acme"]
    assert {p["name"] for p in overview["team"]} == {"Zora Haupt", "Zorro Hümpel"}
    assert [c["name"] for c in overview["customers"]] == ["Carla Contact"]
    assert overview["counts"]["notes"] == 3
    assert overview["activities"][0]["status"] in ("open", "in_progress")
    assert {a["title"] for a in overview["activities"] if a["overdue"]} == {"Zora overdue", "Nobody owns this"}
    unowned = next(a for a in overview["activities"] if a["title"] == "Nobody owns this")
    assert unowned["owners"] == []

    several = _call_tool("bublex_get_account_overview", {"name": "overview"})
    assert {c["id"] for c in several["candidates"]} == {ids["acme"], ids["globex"]}

    customer = _call_tool("bublex_get_customer_overview", {"names": ["carla"]})["results"][0]["matches"][0]
    assert customer["customer"]["email"] == "carla@example.com"
    assert [a["name"] for a in customer["accounts"]] == ["Overview Acme"]
    assert [n["title"] for n in customer["latest_notes"]] == ["Acme only note"]


def test_mcp_list_tools_filter_by_person_customer_and_due_state():
    ids = _seed_overview_data()

    paged = _call_tool("bublex_list_notes", {"person_id": ids["zora"], "limit": 2})
    by_person = paged["items"]
    assert [n["title"] for n in by_person] == ["Zora newest note", "Secret note"]
    # a capped result says so: total counts all matches, has_more tells the caller to page on
    assert paged["total"] >= 3 and paged["has_more"] is True and paged["skip"] == 0
    rest = _call_tool("bublex_list_notes", {"person_id": ids["zora"], "skip": 2, "limit": 50})
    assert rest["total"] == paged["total"] and rest["has_more"] is False
    assert len(rest["items"]) == paged["total"] - 2
    assert _call_tool("bublex_list_notes", {"customer_id": ids["contact"]})["items"][0]["title"] == "Acme only note"
    verbose = _call_tool("bublex_list_notes", {"person_id": ids["zora"], "compact": False})["items"][0]
    assert "assigned_persons" in verbose

    overdue = _call_tool("bublex_list_action_items", {"overdue": True, "account_id": ids["acme"]})["items"]
    assert {a["title"] for a in overdue} == {"Zora overdue", "Nobody owns this"}
    by_due = _call_tool("bublex_list_action_items", {"account_id": ids["acme"], "sort": "due_date"})["items"]
    assert [a["due_date"] for a in by_due] == sorted(a["due_date"] for a in by_due)
    assert _call_tool("bublex_list_action_items", {"query": "soon"})["items"][0]["owners"] == [{"id": ids["zora"], "name": "Zora Haupt"}]

    people = _call_tool("bublex_list_people", {"account_id": ids["globex"]})["items"]
    assert {p["name"] for p in people} == {"Zora Haupt", "Anna Zeta"}
    assert "accounts" not in people[0] and people[0]["account_count"] >= 1
    with_accounts = _call_tool("bublex_list_people", {"query": "zorro", "include_accounts": True})["items"]
    assert with_accounts[0]["accounts"] == [{"id": ids["acme"], "name": "Overview Acme"}]
    assert _call_tool("bublex_list_customers", {"query": "carla"})["items"][0]["id"] == ids["contact"]


def test_old_synaptik_tool_names_are_hidden_aliases():
    """Renamed to bublex_*: calls to the old names still work, but they are not listed."""
    names = {tool["name"] for tool in _rpc("tools/list", request_id=40)["tools"]}
    assert names and not any(n.startswith("synaptik_") for n in names)
    assert "bublex_list_accounts" in names
    assert "synaptik_list_accounts" not in client.get("/mcp").json()["tools"]
    old = _call_tool("synaptik_list_accounts", {}, request_id=41)
    new = _call_tool("bublex_list_accounts", {}, request_id=42)
    assert old == new
    assert _call_tool_error("synaptik_no_such_tool", {}, request_id=43)["code"] == -32602
    assert mcp_api._tool_kind("bublex_delete_note") == "delete" and mcp_api._tool_kind("synaptik_delete_note") == "delete"
