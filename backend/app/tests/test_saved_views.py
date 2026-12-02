"""Saved views (BL-032): REST, validation, bulk import, MCP tools and the migration."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_saved_views.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.migrations.scripts import m0018_saved_views  # noqa: E402

init_db()
client = TestClient(app)


def _create(scope="accounts", name="My view", filters=None):
    return client.post("/api/saved-views", json={"scope": scope, "name": name, "filters": filters or {}})


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(autouse=True)
def clean():
    db = SessionLocal()
    try:
        from app.models.saved_view import SavedView

        db.query(SavedView).delete()
        db.commit()
    finally:
        db.close()


def test_create_list_get_update_delete_roundtrip():
    created = _create(name="Berlin with notes", filters={"person_id": 3, "search": "ber", "only_with_notes": True})
    assert created.status_code == 201, created.text
    view = created.json()
    assert view["scope"] == "accounts" and view["position"] == 0
    assert view["filters"] == {"person_id": 3, "search": "ber", "only_with_notes": True}

    assert client.get(f"/api/saved-views/{view['id']}").json()["name"] == "Berlin with notes"
    assert [v["id"] for v in client.get("/api/saved-views").json()] == [view["id"]]

    updated = client.put(f"/api/saved-views/{view['id']}", json={"name": "Berlin", "filters": {"search": "ber"}})
    assert updated.status_code == 200 and updated.json()["name"] == "Berlin"
    assert updated.json()["filters"] == {"search": "ber"}

    assert client.delete(f"/api/saved-views/{view['id']}").status_code == 204
    assert client.get(f"/api/saved-views/{view['id']}").status_code == 404
    assert client.delete(f"/api/saved-views/{view['id']}").status_code == 404


def test_names_are_unique_per_scope_ignoring_case_and_spacing():
    assert _create(name="Hot accounts").status_code == 201
    assert _create(name="  hot   ACCOUNTS ").status_code == 409
    assert _create(scope="activities", name="Hot accounts").status_code == 201  # other scope is fine
    other = _create(name="Cold").json()
    assert client.put(f"/api/saved-views/{other['id']}", json={"name": "HOT accounts"}).status_code == 409
    # keeping its own name (different case) is allowed
    assert client.put(f"/api/saved-views/{other['id']}", json={"name": "COLD"}).status_code == 200


def test_validation():
    assert _create(scope="nope").status_code == 422
    assert _create(name="   ").status_code == 422
    assert _create(name="x" * 81).status_code == 422
    assert client.post("/api/saved-views", json={"scope": "accounts", "name": "n", "filters": [1]}).status_code == 422
    assert _create(name="big", filters={"k": "x" * 9000}).status_code == 422
    assert client.get("/api/saved-views?scope=bogus").status_code == 422
    assert client.put("/api/saved-views/999", json={"name": "x"}).status_code == 404


def test_list_is_filtered_by_scope_and_ordered_by_position():
    a = _create(name="A").json()
    b = _create(name="B").json()
    c = _create(name="C").json()
    _create(scope="notes", name="N")
    assert [v["name"] for v in client.get("/api/saved-views?scope=accounts").json()] == ["A", "B", "C"]
    assert [v["position"] for v in (a, b, c)] == [0, 1, 2]
    client.put(f"/api/saved-views/{c['id']}", json={"position": 0})
    client.put(f"/api/saved-views/{a['id']}", json={"position": 5})
    assert [v["name"] for v in client.get("/api/saved-views?scope=accounts").json()] == ["C", "B", "A"]
    assert {v["scope"] for v in client.get("/api/saved-views").json()} == {"accounts", "notes"}


def test_import_is_idempotent_and_skips_bad_or_duplicate_entries():
    payload = {"views": [
        {"scope": "notes", "name": "Customer meetings", "filters": {"meeting_type": "customer"}},
        {"scope": "activities", "name": "High priority", "filters": {"priority": "high"}},
        {"scope": "bogus", "name": "Bad scope", "filters": {}},
        {"scope": "notes", "name": "customer MEETINGS", "filters": {}},
    ]}
    first = client.post("/api/saved-views/import", json=payload)
    assert first.status_code == 200 and first.json() == {"imported": 2, "skipped": 2}
    again = client.post("/api/saved-views/import", json=payload)
    assert again.json() == {"imported": 0, "skipped": 4}
    assert len(client.get("/api/saved-views").json()) == 2


def test_mcp_tools_cover_the_whole_lifecycle():
    created = _mcp("bublex_create_saved_view", {"scope": "accounts", "name": "Mine", "filters": {"only_with_notes": True}})
    data = created["result"]["structuredContent"]
    assert data["created"] is True and data["saved_view"]["filters"] == {"only_with_notes": True}
    view_id = data["saved_view"]["id"]

    again = _mcp("bublex_create_saved_view", {"scope": "accounts", "name": "mine"})["result"]["structuredContent"]
    assert again["created"] is False and again["saved_view"]["id"] == view_id

    listed = _mcp("bublex_list_saved_views", {"scope": "accounts"})["result"]["structuredContent"]["saved_views"]
    assert [v["id"] for v in listed] == [view_id]

    updated = _mcp("bublex_update_saved_view", {"view_id": view_id, "name": "Renamed", "filters": {"search": "x"}})
    assert updated["result"]["structuredContent"]["saved_view"]["name"] == "Renamed"
    # REST sees what MCP wrote
    assert client.get(f"/api/saved-views/{view_id}").json()["filters"] == {"search": "x"}

    clash = _mcp("bublex_create_saved_view", {"scope": "accounts", "name": "Other"})["result"]["structuredContent"]["saved_view"]["id"]
    bad = _mcp("bublex_update_saved_view", {"view_id": clash, "name": "renamed"})
    assert "error" in bad or bad["result"].get("isError")

    assert _mcp("bublex_delete_saved_view", {"view_id": view_id})["result"]["structuredContent"]["deleted"] is True
    missing = _mcp("bublex_delete_saved_view", {"view_id": view_id})
    assert "error" in missing or missing["result"].get("isError")


def test_migration_is_idempotent_and_keeps_rows():
    _create(name="Keep me")
    with engine.begin() as conn:
        m0018_saved_views.up(conn)
        m0018_saved_views.up(conn)
    assert [v["name"] for v in client.get("/api/saved-views").json()] == ["Keep me"]
