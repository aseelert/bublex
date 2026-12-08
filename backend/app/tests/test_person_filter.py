"""Person filters with several people (issue #137): ``person_ids`` next to the single id on the REST
endpoints (accounts, activities, notes of an account, calendar feed), the matching MCP tool arguments
and saved views that store ``person_ids`` or the old ``person_id``."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_person_filter.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.notes as notes_api  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.person_filter import parse_person_ids  # noqa: E402

init_db()
client = TestClient(app)


@pytest.fixture(scope="module", autouse=True)
def _no_indexing():
    """Keep the embedder out of these tests, and the patches out of the other test modules."""
    patch = pytest.MonkeyPatch()
    patch.setattr(mcp_api, "_refresh_embedding", lambda *args, **kwargs: False)
    patch.setattr(notes_api, "_upsert_note_embedding", lambda *args, **kwargs: None)
    patch.setattr(notes_api, "schedule_note_embedding", lambda *args, **kwargs: False)
    yield
    patch.undo()


def _post(path, body):
    response = client.post(path, json=body)
    assert response.status_code in (200, 201), response.text
    return response.json()


def _call(name, arguments=None):
    response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.fixture(scope="module")
def data():
    """Three people and three accounts: Alex on A and C, Sam on B and C, Kim on nothing.
    Activities and notes are assigned the same way (item A1 -> Alex, B1 -> Sam, C1 -> Alex AND Sam)."""
    alex, sam, kim = (_post("/api/persons", {"name": name}) for name in ("Alex Filter", "Sam Filter", "Kim Filter"))
    acc_a = _post("/api/accounts", {"name": "Filter A", "assigned_person_ids": [alex["id"]]})
    acc_b = _post("/api/accounts", {"name": "Filter B", "assigned_person_ids": [sam["id"]]})
    acc_c = _post("/api/accounts", {"name": "Filter C", "assigned_person_ids": [alex["id"], sam["id"]]})
    items = {}
    for key, account, people in (("A1", acc_a, [alex]), ("B1", acc_b, [sam]), ("C1", acc_c, [alex, sam]), ("N1", acc_a, [])):
        items[key] = _post("/api/action-items", {
            "account_id": account["id"], "title": f"Item {key}", "due_date": "2026-11-05",
            "assigned_person_ids": [p["id"] for p in people],
        })
    notes = {}
    for key, people in (("n_alex", [alex]), ("n_sam", [sam]), ("n_both", [alex, sam]), ("n_none", [])):
        notes[key] = _post(f"/api/accounts/{acc_c['id']}/notes", {"title": f"Note {key}", "content": key, "assigned_person_ids": [p["id"] for p in people]})
    return {"alex": alex, "sam": sam, "kim": kim, "A": acc_a, "B": acc_b, "C": acc_c, "items": items, "notes": notes}


# ---------------------------------------------------------------- parsing


def test_parse_person_ids():
    assert parse_person_ids() is None
    assert parse_person_ids(None, "") is None
    assert parse_person_ids(None, " , ,") is None
    assert parse_person_ids(3) == [3]
    assert parse_person_ids(None, "1, 2,3") == [1, 2, 3]
    assert parse_person_ids(2, "1,2,3") == [2, 1, 3]  # union, no duplicates
    assert parse_person_ids(None, [4, "5"]) == [4, 5]
    for bad in ("1,x", "1.5", "true", [True], ["a"]):
        with pytest.raises(ValueError):
            parse_person_ids(None, bad)


# ---------------------------------------------------------------- REST


def _names(rows, key="name"):
    return sorted(row[key] for row in rows)


def test_accounts_person_ids(data):
    alex, sam, kim = data["alex"]["id"], data["sam"]["id"], data["kim"]["id"]
    ours = {"Filter A", "Filter B", "Filter C"}

    def listed(**params):
        r = client.get("/api/accounts", params={"limit": 1000, **params})
        assert r.status_code == 200, r.text
        return {a["name"] for a in r.json()} & ours

    assert listed(person_id=alex) == {"Filter A", "Filter C"}  # the single id still works
    assert listed(person_ids=f"{alex},{sam}") == ours  # any of them
    assert listed(person_ids=f"{alex}") == {"Filter A", "Filter C"}
    assert listed(person_id=alex, person_ids=f"{sam}") == ours  # union
    assert listed(person_ids=f"{kim}") == set()
    assert listed(person_ids=f"{kim}, ,{sam},") == {"Filter B", "Filter C"}  # empty entries are ignored
    assert listed(person_ids="") == ours  # no filter
    assert client.get("/api/accounts", params={"person_ids": "1,abc"}).status_code == 422


def test_accounts_list_has_no_duplicates_for_several_people(data):
    rows = client.get("/api/accounts", params={"limit": 1000, "person_ids":f"{data['alex']['id']},{data['sam']['id']}"}).json()
    ids = [a["id"] for a in rows]
    assert len(ids) == len(set(ids))  # Filter C matches twice but is listed once


def test_action_items_person_ids(data):
    alex, sam, kim = data["alex"]["id"], data["sam"]["id"], data["kim"]["id"]

    def listed(**params):
        r = client.get("/api/action-items", params={"limit": 500, "order_by": "created_at", **params})
        assert r.status_code == 200, r.text
        return sorted(row["title"] for row in r.json())

    assert listed(assigned_person_id=alex) == ["Item A1", "Item C1"]
    assert listed(person_ids=f"{alex},{sam}") == ["Item A1", "Item B1", "Item C1"]  # C1 only once
    assert listed(assigned_person_id=alex, person_ids=f"{sam}") == ["Item A1", "Item B1", "Item C1"]
    assert listed(person_ids=f"{kim}") == []
    assert listed(person_ids=f" {sam} ,") == ["Item B1", "Item C1"]
    assert {"Item A1", "Item B1", "Item C1", "Item N1"} <= set(listed())  # no filter: everything, including the unassigned one
    assert client.get("/api/action-items", params={"person_ids": "x"}).status_code == 422


def test_notes_of_an_account_person_ids(data):
    alex, sam, kim = data["alex"]["id"], data["sam"]["id"], data["kim"]["id"]
    account = data["C"]["id"]

    def listed(**params):
        r = client.get(f"/api/accounts/{account}/notes", params=params)
        assert r.status_code == 200, r.text
        assert int(r.headers["X-Total-Count"]) == len(r.json())
        return sorted(row["title"] for row in r.json())

    assert listed(assigned_person_id=alex) == ["Note n_alex", "Note n_both"]
    assert listed(person_ids=f"{alex},{sam}") == ["Note n_alex", "Note n_both", "Note n_sam"]
    assert listed(assigned_person_id=alex, person_ids=f"{sam}") == ["Note n_alex", "Note n_both", "Note n_sam"]
    assert listed(person_ids=f"{kim}") == []
    assert len(listed()) == 4
    assert client.get(f"/api/accounts/{account}/notes", params={"person_ids": "1;2"}).status_code == 422


def _events(ics):
    return ics.count("BEGIN:VEVENT")


def test_calendar_feed_person_ids(data, monkeypatch):
    monkeypatch.setenv("CALENDAR_TIMEZONE", "Europe/Berlin")
    alex, sam, kim = data["alex"]["id"], data["sam"]["id"], data["kim"]["id"]

    def feed(**params):
        r = client.get("/api/calendar/feed.ics", params=params)
        assert r.status_code == 200, r.text
        return r.text

    assert _events(feed(person_id=alex)) == 2
    both = feed(person_ids=f"{alex},{sam}")
    assert _events(both) == 3 and "Item A1" in both and "Item B1" in both and "Item C1" in both
    assert _events(feed(person_id=alex, person_ids=f"{sam}")) == 3
    assert _events(feed(person_ids=f"{kim}")) == 0
    everything = feed(person_ids=",")  # empty = no filter
    assert all(f"Item {key}" in everything for key in ("A1", "B1", "C1", "N1"))
    assert client.get("/api/calendar/feed.ics", params={"person_ids": "a"}).status_code == 422
    assert client.head("/api/calendar/feed.ics", params={"person_ids": f"{alex},{sam}"}).status_code == 200


# ---------------------------------------------------------------- MCP


def _result(response):
    assert "error" not in response, response
    return response["result"]["structuredContent"]


def test_mcp_list_accounts_person_ids(data):
    alex, sam, kim = data["alex"]["id"], data["sam"]["id"], data["kim"]["id"]
    ours = {"Filter A", "Filter B", "Filter C"}

    def listed(**args):
        return {a["name"] for a in _result(_call("bublex_list_accounts", {"limit": 100, "query": "Filter", **args}))["items"]} & ours

    assert listed(person_id=alex) == {"Filter A", "Filter C"}
    assert listed(person_ids=[alex, sam]) == ours
    assert listed(person_id=alex, person_ids=[sam]) == ours
    assert listed(person_ids=[kim]) == set()
    assert listed(person_ids=[]) == ours
    assert _call("bublex_list_accounts", {"person_ids": ["x"]})["result"]["isError"] is True


def test_mcp_list_action_items_person_ids(data):
    alex, sam, kim = data["alex"]["id"], data["sam"]["id"], data["kim"]["id"]

    def listed(**args):
        return sorted(r["title"] for r in _result(_call("bublex_list_action_items", {"limit": 100, **args}))["items"])

    assert listed(assigned_person_id=alex) == ["Item A1", "Item C1"]
    assert listed(person_ids=[alex, sam]) == ["Item A1", "Item B1", "Item C1"]
    assert listed(assigned_person_id=alex, person_ids=[sam]) == ["Item A1", "Item B1", "Item C1"]
    assert listed(person_ids=[kim]) == []


def test_mcp_list_notes_person_ids(data):
    alex, sam, kim = data["alex"]["id"], data["sam"]["id"], data["kim"]["id"]
    account = data["C"]["id"]

    def listed(**args):
        result = _result(_call("bublex_list_notes", {"account_id": account, **args}))
        assert result["total"] == len(result["items"])
        return sorted(n["title"] for n in result["items"])

    assert listed(person_id=alex) == ["Note n_alex", "Note n_both"]
    assert listed(person_ids=[alex, sam]) == ["Note n_alex", "Note n_both", "Note n_sam"]
    assert listed(person_ids=[kim]) == []


def test_mcp_export_ics_person_ids(data):
    alex, sam, kim = data["alex"]["id"], data["sam"]["id"], data["kim"]["id"]

    def count(**args):
        return _result(_call("bublex_export_ics", {"feed": True, **args}))["event_count"]

    assert count(person_id=alex) == 2
    assert count(person_ids=[alex, sam]) == 3
    assert count(person_ids=[kim]) == 0
    assert _call("bublex_export_ics", {"feed": True, "person_ids": ["x"]})["result"]["isError"] is True


def test_mcp_tool_schemas_offer_person_ids():
    listing = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"}).json()["result"]["tools"]
    tools = {t["name"]: t for t in listing}
    for name in ("bublex_list_accounts", "bublex_list_notes", "bublex_list_action_items", "bublex_export_ics"):
        schema = tools[name]["inputSchema"]["properties"]["person_ids"]
        assert schema["type"] == "array" and schema["items"]["type"] == "integer"


# ---------------------------------------------------------------- saved views


def test_saved_views_keep_old_single_person_and_store_several():
    """The server stores filters as given: a view saved before the picker holds person_id, new ones person_ids."""
    old = _post("/api/saved-views", {"scope": "accounts", "name": "Old single person", "filters": {"person_id": 7, "only_with_notes": True}})
    assert client.get(f"/api/saved-views/{old['id']}").json()["filters"] == {"person_id": 7, "only_with_notes": True}
    new = _post("/api/saved-views", {"scope": "accounts", "name": "Several people", "filters": {"person_ids": [7, 9], "search": "ber"}})
    assert client.get(f"/api/saved-views/{new['id']}").json()["filters"] == {"person_ids": [7, 9], "search": "ber"}
    listed = _result(_call("bublex_list_saved_views", {"scope": "accounts"}))
    by_name = {v["name"]: v["filters"] for v in listed["items"]}
    assert by_name["Old single person"] == {"person_id": 7, "only_with_notes": True}
    assert by_name["Several people"] == {"person_ids": [7, 9], "search": "ber"}
