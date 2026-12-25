"""MCP quality: error contract, annotations, toolsets, names instead of ids, one list envelope, batch create."""
import json
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_mcp_quality.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.api import mcp_common  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.customer import Customer  # noqa: E402
from app.models.person import Person  # noqa: E402

init_db()
import pytest  # noqa: E402

from app.features import FEATURES, is_enabled, set_enabled  # noqa: E402


@pytest.fixture(autouse=True, scope="module")
def _all_features_on():
    """Every feature on while these tests check the shape of every tool (a switched-off feature hides its tools,
    see test_mcp_features); the switches are put back afterwards for the next test module."""
    db = SessionLocal()
    try:
        before = {f.key: is_enabled(db, f.key) for f in FEATURES}
        for f in FEATURES:
            set_enabled(db, f.key, True)
    finally:
        db.close()
    yield
    db = SessionLocal()
    try:
        for key, on in before.items():
            set_enabled(db, key, on)
    finally:
        db.close()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)

# Tool list budget: tools/list is sent to the model on every session. Raise it on purpose, never by accident.
MAX_TOOLS_LIST_BYTES = 129_600  # 25.12.2026: raised by 1,800 for the connected tools (#274 to #280), each behind its own switch: create_review_deck, import_contacts. 23.12.2026: raised by 2,800 for the three share tools (export, preview, import), which are behind mcp_admin_tools. 18.12.2026: raised by 200 for bublex_list_archive (#161) together with the clean-up arguments (#160); before that lowered from 128,300 after the trims (no empty "required", no idempotentHint on read tools, shorter shared argument texts); the list was 123,759 bytes then. Earlier raises: sponsorship, wiki search and check, stop_ai_task, the year-review tools of the goals, account look, webhooks, history, timeline, merge/export, bulk, doctor, statistics insights, goal tools and settings
MAX_CORE_TOOLSET_BYTES = 40_000  # ?toolset=core: about 10,000 tokens, what the model vendors name as a comfortable tool list
MAX_DESCRIPTION_CHARS = 400
MAX_READ_TOOLSET_BYTES = 22_000


def _post(method, params=None, url="/mcp", headers=None, request_id=1):
    response = client.post(url, json={"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}}, headers=headers or {})
    assert response.status_code == 200, response.text
    return response.json()


def _ok(name, arguments=None):
    payload = _post("tools/call", {"name": name, "arguments": arguments or {}})
    assert "error" not in payload, payload
    assert not payload["result"].get("isError"), payload
    return payload["result"]["structuredContent"]


def _fail(name, arguments=None) -> str:
    payload = _post("tools/call", {"name": name, "arguments": arguments or {}})
    assert "error" not in payload, payload
    result = payload["result"]
    assert result["isError"] is True, result
    assert len(result["content"]) == 1 and result["content"][0]["type"] == "text"
    return result["content"][0]["text"]


def _seed():
    db = SessionLocal()
    try:
        acme = Account(name="Quality Acme Retail")
        acme2 = Account(name="Quality Bluefield Energy")
        a = Person(name="Quentin Alpha", role_type="Seller", email="alpha@example.com", phone="+49 1")
        b = Person(name="Quirin Beta", role_type="Seller")
        c = Person(name="Quirin Gamma", role_type="Seller")
        k = Customer(name="Carla Quality", email="carla@example.com", phone="+49 2")
        db.add_all([acme, acme2, a, b, c, k])
        db.commit()
        return {"acme": acme.id, "blue": acme2.id, "alpha": a.id, "beta": b.id, "gamma": c.id, "carla": k.id}
    finally:
        db.close()


IDS = _seed()


# ---------------------------------------------------------------- error contract


def test_tool_failures_are_results_with_is_error_and_an_actionable_text():
    text = _fail("bublex_create_note", {"account": "Quality Acmee Retail", "title": "x"})
    assert "No account named" in text and "Did you mean" in text and "Quality Acme Retail" in text
    assert "Traceback" not in text and "sqlalchemy" not in text.lower()
    assert "not found" in _fail("bublex_get_note", {"note_id": 99999999})
    missing = _fail("bublex_get_note", {})
    assert "note_id" in missing
    assert "must be integer" in _fail("bublex_get_note", {"note_id": "abc"})
    assert "must be one of" in _fail("bublex_list_action_items", {"status": "later"})


def test_malformed_requests_stay_json_rpc_errors():
    assert _post("tools/call", {"name": "bublex_nothing", "arguments": {}})["error"]["code"] == -32602
    assert _post("tools/call", {"arguments": {}})["error"]["code"] == -32602
    assert _post("tools/call", {"name": "bublex_find", "arguments": ["x"]})["error"]["code"] == -32602
    assert _post("tools/list", {"toolset": "everything"})["error"]["code"] == -32602
    assert _post("tools/frobnicate")["error"]["code"] == -32601


def test_unexpected_exceptions_never_echo_their_text(monkeypatch):
    def boom(db, args):
        raise RuntimeError("secret /Users/someone/path password=hunter2")

    monkeypatch.setitem(mcp_api.TOOL_HANDLERS, "bublex_get_index_health", boom)
    text = _fail("bublex_get_index_health")
    assert "hunter2" not in text and "/Users" not in text and "RuntimeError" not in text
    assert "Bublex log" in text


# ---------------------------------------------------------------- annotations and toolsets


def test_every_tool_has_annotations_derived_from_its_kind():
    tools = _post("tools/list")["result"]["tools"]
    assert len(tools) == len(mcp_api.TOOLS)
    for tool in tools:
        kind = mcp_api._tool_kind(tool["name"])
        a = tool["annotations"]
        assert set(a) >= {"readOnlyHint", "destructiveHint"}, tool["name"]
        assert a["readOnlyHint"] is (kind == "read"), tool["name"]
        assert a["destructiveHint"] is (kind == "delete" or tool["name"] == "bublex_merge_notes"), tool["name"]
        if kind == "read":  # idempotentHint only means something for a tool that changes data, so read tools leave it out
            assert a["destructiveHint"] is False and "idempotentHint" not in a, tool["name"]
        else:
            assert isinstance(a["idempotentHint"], bool), tool["name"]
        assert tool["inputSchema"].get("required") != [], tool["name"]  # an empty list is left out
    by = {t["name"]: t["annotations"] for t in tools}
    assert by["bublex_delete_note"]["destructiveHint"] is True
    assert by["bublex_create_note"]["readOnlyHint"] is False and by["bublex_create_note"]["idempotentHint"] is False
    assert by["bublex_update_note"]["idempotentHint"] is True
    assert by["bublex_get_update_status"]["readOnlyHint"] is True  # "_update_" in a get tool is not an update


def test_a_name_that_starts_like_a_read_is_a_read():
    for tool in mcp_api.TOOLS:
        name = tool["name"]
        if name.startswith(("bublex_get_", "bublex_list_", "bublex_find", "bublex_search_", "bublex_check_", "bublex_preview_")):
            assert mcp_api._tool_kind(name) == "read", name
        if "_delete_" in name:
            assert mcp_api._tool_kind(name) == "delete", name


def test_toolsets_narrow_tools_list_and_default_is_all():
    everything = {t["name"] for t in _post("tools/list")["result"]["tools"]}
    assert everything == {t["name"] for t in mcp_api.TOOLS}
    read = {t["name"] for t in _post("tools/list", url="/mcp?toolset=read")["result"]["tools"]}
    assert 10 <= len(read) <= 20 and read <= everything
    assert all(mcp_api._tool_kind(n) == "read" for n in read)
    core = {t["name"] for t in _post("tools/list", headers={"X-Bublex-Toolset": "core"})["result"]["tools"]}
    assert read < core and "bublex_create_note" in core and "bublex_delete_note" not in core
    write = {t["name"] for t in _post("tools/list", {"toolset": "write"})["result"]["tools"]}
    assert core <= write and "bublex_delete_note" not in write
    admin = {t["name"] for t in _post("tools/list", url="/mcp?toolset=admin")["result"]["tools"]}
    assert "bublex_delete_note" in admin and "bublex_create_note" not in admin
    assert write | admin == everything and not (write & admin)
    combined = {t["name"] for t in _post("tools/list", url="/mcp?toolset=read,admin")["result"]["tools"]}
    assert combined == read | admin
    # a toolset only narrows the list; every tool stays callable
    assert _ok("bublex_get_index_health") is not None


def test_tools_list_size_budget():
    tools = _post("tools/list")["result"]["tools"]
    size = len(json.dumps(tools, separators=(",", ":")))
    assert size <= MAX_TOOLS_LIST_BYTES, f"tools/list is {size} bytes (budget {MAX_TOOLS_LIST_BYTES}); shorten descriptions or schemas, or raise the budget on purpose"
    longest = max(tools, key=lambda t: len(t["description"]))
    assert len(longest["description"]) <= MAX_DESCRIPTION_CHARS, longest["name"]
    read = _post("tools/list", url="/mcp?toolset=read")["result"]["tools"]
    assert len(json.dumps(read, separators=(",", ":"))) <= MAX_READ_TOOLSET_BYTES
    core = _post("tools/list", url="/mcp?toolset=core")["result"]["tools"]
    assert len(json.dumps(core, separators=(",", ":"))) <= MAX_CORE_TOOLSET_BYTES
    # formatting rules moved to the guide, the create/update tools only point to it
    by = {t["name"]: t["description"] for t in tools}
    assert "bublex_get_formatting_guide" in by["bublex_create_note"] and "bublex_get_formatting_guide" in by["bublex_update_note"]
    guide = _ok("bublex_get_formatting_guide", {"kind": "note"})["guide"]
    assert "status quote" in guide and "add_update" in guide and "newest first" in guide


# ---------------------------------------------------------------- names instead of ids


def test_account_and_assignees_by_name_on_create_note_and_action_item():
    note = _ok("bublex_create_note", {"account": "quality acme", "title": "By name", "assignees": ["Quentin Alpha"]})["note"]
    assert note["account_id"] == IDS["acme"] and [p["id"] for p in note["assigned_persons"]] == [IDS["alpha"]]
    item = _ok("bublex_create_action_item", {"account": "Quality Bluefield Energy", "title": "Call", "assignees": ["alpha", IDS["beta"]]})["action_item"]
    assert item["account_id"] == IDS["blue"] and sorted(p["id"] for p in item["assigned_persons"]) == sorted([IDS["alpha"], IDS["beta"]])
    # ids keep working, and a name next to an id of the same record is fine
    again = _ok("bublex_create_action_item", {"account_id": IDS["acme"], "account": "Quality Acme Retail", "title": "Both"})["action_item"]
    assert again["account_id"] == IDS["acme"]
    updated = _ok("bublex_update_note", {"note_id": note["id"], "assignees": ["Quirin Beta"], "assigned_person_ids": [IDS["alpha"]]})["note"]
    assert sorted(p["id"] for p in updated["assigned_persons"]) == sorted([IDS["alpha"], IDS["beta"]])
    moved = _ok("bublex_update_action_item", {"action_item_id": item["id"], "account": "Quality Acme Retail"})["action_item"]
    assert moved["account_id"] == IDS["acme"]


def test_ambiguous_and_unknown_names_list_candidates():
    text = _fail("bublex_create_action_item", {"account": "Quality Acme Retail", "title": "x", "assignees": ["Quirin"]})
    assert "matches 2 people" in text and "Quirin Beta (id" in text and "Quirin Gamma (id" in text
    assert "No person named" in _fail("bublex_create_action_item", {"account": "Quality Acme Retail", "title": "x", "assignees": ["Zzzzzz Nobody"]})
    assert "Pass only one" in _fail("bublex_create_note", {"account": "Quality Acme Retail", "account_id": IDS["blue"], "title": "x"})
    assert "account (name) or account_id" in _fail("bublex_create_note", {"title": "x"})
    assert "not found" in _fail("bublex_create_note", {"account_id": 99999999, "title": "x"})


def test_account_name_on_opportunities_and_list_filters():
    opp = _ok("bublex_create_opportunity", {"account": "Quality Bluefield", "title": "Deal", "link": "https://example.com/deal-q"})["opportunity"]
    assert opp["account_id"] == IDS["blue"]
    moved = _ok("bublex_update_opportunity", {"opportunity_id": opp["id"], "account": "Quality Acme Retail"})["opportunity"]
    assert moved["account_id"] == IDS["acme"]
    listed = _ok("bublex_list_opportunities", {"account": "Quality Acme Retail"})
    assert [o["id"] for o in listed["items"]] == [opp["id"]]
    _ok("bublex_create_note", {"account": "Quality Acme Retail", "title": "Filter me", "assignees": ["Quentin Alpha"]})
    notes = _ok("bublex_list_notes", {"account": "Quality Acme Retail", "person_names": ["Quentin Alpha"]})
    assert notes["total"] >= 1 and all(any(p["name"] == "Quentin Alpha" for p in n["people"]) for n in notes["items"])
    assert "matches 2 people" in _fail("bublex_list_action_items", {"person_names": ["Quirin"]})
    accounts = _ok("bublex_list_accounts", {"person_names": ["Quentin Alpha"]})
    assert accounts["total"] == 0 or all(a["id"] for a in accounts["items"])


# ---------------------------------------------------------------- compact rows


def test_compact_rows_use_id_name_refs_and_detail_gives_everything():
    note = _ok("bublex_create_note", {"account_id": IDS["acme"], "title": "Compact", "assignees": ["Quentin Alpha"], "customer_ids": [IDS["carla"]]})["note"]
    row = next(n for n in _ok("bublex_list_notes", {"account_id": IDS["acme"], "query": "Compact"})["items"] if n["id"] == note["id"])
    assert row["people"] == [{"id": IDS["alpha"], "name": "Quentin Alpha"}] and row["customers"] == [{"id": IDS["carla"], "name": "Carla Quality"}]
    assert "alpha@example.com" not in json.dumps(row) and "carla@example.com" not in json.dumps(row)
    full = next(n for n in _ok("bublex_list_notes", {"account_id": IDS["acme"], "query": "Compact", "detail": True})["items"] if n["id"] == note["id"])
    assert full["assigned_persons"][0]["email"] == "alpha@example.com"

    people = _ok("bublex_list_people", {"query": "Quentin"})["items"]
    assert "email" not in people[0] and "phone" not in people[0]
    assert _ok("bublex_list_people", {"query": "Quentin", "detail": True})["items"][0]["email"] == "alpha@example.com"
    customers = _ok("bublex_list_customers", {"query": "Carla"})["items"]
    assert all("email" not in c and c["accounts"] is not None for c in customers)
    detail_rows = {c["id"]: c for c in _ok("bublex_list_customers", {"query": "Carla", "detail": True})["items"]}
    assert detail_rows[IDS["carla"]]["phone"] == "+49 2"
    accounts = _ok("bublex_list_accounts", {"query": "Quality Acme"})["items"]
    assert all(set(p) == {"id", "name"} for a in accounts for p in a["assigned_persons"] + a["assigned_customers"])
    acts = _ok("bublex_list_action_items", {"account_id": IDS["acme"]})["items"]
    assert all(set(o) == {"id", "name"} for a in acts for o in a["owners"])


def test_fields_projection_keeps_id():
    rows = _ok("bublex_list_people", {"query": "Quirin", "fields": ["name"]})["items"]
    assert rows and all(set(r) == {"id", "name"} for r in rows)


# ---------------------------------------------------------------- one list envelope


LIST_CALLS = {
    "bublex_list_accounts": {}, "bublex_list_notes": {}, "bublex_list_action_items": {}, "bublex_list_people": {},
    "bublex_list_customers": {}, "bublex_list_tags": {}, "bublex_list_roles": {}, "bublex_list_clusters": {},
    "bublex_list_opportunities": {}, "bublex_list_backups": {}, "bublex_list_note_links": {"note_id": None},
    "bublex_list_recurring_action_items": {}, "bublex_list_product_highlights": {}, "bublex_list_note_templates": {},
    "bublex_list_saved_views": {}, "bublex_list_webhooks": {}, "bublex_list_goals": {}, "bublex_list_goal_suggestions": {}, "bublex_search_notes": {"query": "Compact"},
    "bublex_list_archive": {"kind": "notes"},
}


def test_every_list_tool_returns_the_same_envelope():
    note_id = _ok("bublex_create_note", {"account_id": IDS["acme"], "title": "Envelope"})["note"]["id"]
    for name, args in LIST_CALLS.items():
        args = {**args, **({"note_id": note_id} if "note_id" in args else {})}
        out = _ok(name, args)
        assert {"items", "total", "skip", "has_more", "next_skip", "entity"} <= set(out), name
        assert isinstance(out["items"], list) and isinstance(out["total"], int) and isinstance(out["has_more"], bool), name
        assert out["has_more"] is (out["next_skip"] is not None), name
    # every list tool the server has is covered by the envelope table (tools of optional features excepted)
    optional = {"bublex_list_playbooks", "bublex_list_linkedin_contacts", "bublex_list_linkedin_outreaches"}
    listed = {t["name"] for t in mcp_api.TOOLS if t["name"].startswith("bublex_list_")} - optional
    assert listed <= set(LIST_CALLS), listed - set(LIST_CALLS)


def test_pagination_walks_all_rows_with_skip_and_has_more():
    for i in range(5):
        _ok("bublex_create_person", {"name": f"Pagetest Person {i}"})
    seen, skip = [], 0
    while True:
        page = _ok("bublex_list_people", {"query": "Pagetest", "limit": 2, "skip": skip})
        seen += [p["id"] for p in page["items"]]
        assert page["total"] == 5
        if not page["has_more"]:
            assert page["next_skip"] is None
            break
        skip = page["next_skip"]
    assert len(seen) == 5 and len(set(seen)) == 5
    # list tools that returned everything before are paged too
    roles = _ok("bublex_list_roles", {"limit": 1})
    assert len(roles["items"]) == 1 and roles["total"] >= 1


def test_people_and_customer_limits_run_in_sql_not_python():
    from sqlalchemy import event

    from app.database import engine

    statements = []

    def capture(conn, cursor, statement, *rest):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", capture)
    try:
        _ok("bublex_list_people", {"limit": 1})
        _ok("bublex_list_customers", {"limit": 1})
    finally:
        event.remove(engine, "before_cursor_execute", capture)
    selects = [s for s in statements if s.lstrip().upper().startswith("SELECT") and ("FROM persons" in s or "FROM customers" in s)]
    assert any("LIMIT" in s.upper() for s in selects if "FROM persons" in s)
    assert any("LIMIT" in s.upper() for s in selects if "FROM customers" in s)


# ---------------------------------------------------------------- batch create


def test_batch_create_action_items_with_defaults_and_partial_failure():
    out = _ok("bublex_create_action_items", {
        "account": "Quality Acme Retail", "assignees": ["Quentin Alpha"], "due_date": "2026-12-24",
        "items": [
            {"title": "Batch one"},
            {"title": "Batch two", "account": "Quality Bluefield Energy", "assignees": ["Quirin Beta"]},
            {"title": "Batch bad", "account": "Nope Nothing Inc"},
            {"title": "Batch ambiguous", "assignees": ["Quirin"]},
            {"description": "no title"},
        ],
    })
    assert out["created"] == 2 and out["failed"] == 3
    r = out["results"]
    assert r[0]["ok"] and r[0]["action_item"]["account_id"] == IDS["acme"] and r[0]["action_item"]["due_date"] == "2026-12-24"
    assert [p["id"] for p in r[0]["action_item"]["assigned_persons"]] == [IDS["alpha"]]
    assert r[1]["ok"] and r[1]["action_item"]["account_id"] == IDS["blue"] and [p["id"] for p in r[1]["action_item"]["assigned_persons"]] == [IDS["beta"]]
    assert not r[2]["ok"] and "No account named" in r[2]["error"]
    assert not r[3]["ok"] and "matches 2 people" in r[3]["error"]
    assert not r[4]["ok"]
    assert "At most 50" in _fail("bublex_create_action_items", {"items": [{"title": str(i)} for i in range(51)], "account": "Quality Acme Retail"})
    assert "items" in _fail("bublex_create_action_items", {})
    # nothing from the failed rows was stored
    titles = [i["title"] for i in _ok("bublex_list_action_items", {"query": "Batch"})["items"]]
    assert sorted(titles) == ["Batch one", "Batch two"]


def test_batch_tool_is_in_core_toolset_and_parity():
    assert "create_action_items" in {t["name"].removeprefix("bublex_") for t in mcp_api.TOOLS}
    core = {t["name"] for t in _post("tools/list", url="/mcp?toolset=core")["result"]["tools"]}
    assert "bublex_create_action_items" in core
    assert mcp_common.READ_CORE and len(mcp_common.READ_CORE) <= 16
