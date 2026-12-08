"""Change history: one hook writes entity_events for every source, sensitive notes leak nothing, old rows are pruned."""
import os
import sys
import tempfile
from datetime import timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_entity_history_regression.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.models.entity_event import EntityEvent  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import entity_history  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)
API = "/api"


def _mcp(name, arguments=None):
    response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    payload = response.json()
    assert "error" not in payload, payload
    return payload["result"]["structuredContent"]


def _events(**filters):
    response = client.get(f"{API}/history", params=filters)
    assert response.status_code == 200, response.text
    return response.json()


def _account(name, **extra):
    response = client.post(f"{API}/accounts", json={"name": name, **extra})
    assert response.status_code in (200, 201), response.text
    return response.json()


def test_ui_changes_are_logged_with_old_and_new_values():
    account = _account("History Retail")
    response = client.put(f"{API}/accounts/{account['id']}", json={"name": "History Retail AG", "location_city": "Munich"})
    assert response.status_code == 200, response.text
    data = _events(entity_type="account", entity_id=account["id"])
    assert [e["action"] for e in data["events"]] == ["update", "create"]
    update = data["events"][0]
    assert update["source"] == "ui"
    assert update["changed_fields"]["name"] == ["History Retail", "History Retail AG"]
    assert update["changed_fields"]["location_city"] == [None, "Munich"]
    assert "updated_at" not in update["changed_fields"]


def test_mcp_assistant_and_import_sources():
    account = _mcp("bublex_create_account", {"name": "History Source Co"})["account"]
    created = _events(entity_type="account", entity_id=account["id"])["events"]
    assert created[0]["source"] == "mcp" and created[0]["action"] == "create"

    db = SessionLocal()
    try:
        with entity_history.event_source("assistant"):
            row = db.get(Account, account["id"])
            row.location_city = "Hamburg"
            db.commit()
        with entity_history.event_source("import"):
            db.add(ActionItem(account_id=account["id"], title="Imported follow-up"))
            db.commit()
    finally:
        db.close()
    events = _events(account_id=account["id"], limit=20)["events"]
    by_type = {(e["entity_type"], e["action"]): e["source"] for e in events}
    assert by_type[("account", "update")] == "assistant"
    assert by_type[("activity", "create")] == "import"
    assert _events(account_id=account["id"], source="import")["count"] == 1


def test_activity_archive_via_raw_sql_path_and_delete():
    account = _account("History Activities")
    db = SessionLocal()
    try:
        item = ActionItem(account_id=account["id"], title="Call Priya")
        db.add(item)
        db.commit()
        item_id = item.id
        from app.services.action_item_archive import set_archived

        set_archived(db, item_id, True)
        db.commit()
        set_archived(db, item_id, False)
        db.commit()
        db.delete(db.get(ActionItem, item_id))
        db.commit()
    finally:
        db.close()
    actions = [e["action"] for e in _events(entity_type="activity", entity_id=item_id)["events"]]
    assert actions == ["delete", "restore", "archive", "create"]


def test_sensitive_note_content_and_title_are_never_stored():
    account = _account("History Notes")
    db = SessionLocal()
    try:
        secret = Note(account_id=account["id"], title="Salary talk with Alex", content="TOP-SECRET-BODY", is_sensitive=True)
        normal = Note(account_id=account["id"], title="Kickoff", content="Plain body text")
        db.add_all([secret, normal])
        db.commit()
        secret.content = "TOP-SECRET-BODY changed"
        normal.content = "Plain body changed"
        db.commit()
        secret_id, normal_id = secret.id, normal.id
    finally:
        db.close()
    events = _events(account_id=account["id"], entity_type="note")["events"]
    # create only: text edits of a note are not repeated here (the note has versions)
    assert sorted((e["entity_id"], e["action"]) for e in events) == sorted([(secret_id, "create"), (normal_id, "create")])
    dump = str(events)
    assert "TOP-SECRET" not in dump and "Salary" not in dump and "Plain body" not in dump
    assert next(e for e in events if e["entity_id"] == secret_id)["label"] == "(sensitive note)"
    assert next(e for e in events if e["entity_id"] == normal_id)["label"] == "Kickoff"


def test_long_values_are_cut_and_filters_work():
    account = _account("History Long")
    db = SessionLocal()
    try:
        db.get(Account, account["id"]).health_note = "x" * 1000
        db.commit()
    finally:
        db.close()
    event = _events(entity_type="account", entity_id=account["id"], action="update")["events"][0]
    assert len(event["changed_fields"]["health_note"][1]) <= entity_history.MAX_VALUE + 1
    assert _events(entity_type="account", entity_id=account["id"], since="2999-01-01")["count"] == 0
    assert client.get(f"{API}/history", params={"entity_type": "bogus"}).status_code == 422


def test_mcp_get_history_compact_and_full():
    account = _mcp("bublex_create_account", {"name": "History MCP"})["account"]
    _mcp("bublex_update_account", {"account_id": account["id"], "location_city": "Berlin"})
    compact = _mcp("bublex_get_history", {"account_id": account["id"], "entity_type": "account"})
    update = compact["events"][0]
    assert update["action"] == "update" and update["fields"] == ["location_city"] and "Berlin" in update["change"]
    assert "changed_fields" not in update
    full = _mcp("bublex_get_history", {"account_id": account["id"], "compact": False})
    assert full["events"][0]["changed_fields"]["location_city"] == [None, "Berlin"]


def test_personal_accounts_are_left_out_of_cross_account_lists():
    private = _mcp("bublex_create_account", {"name": "History Private", "is_personal": True})["account"]
    assert all(e["account_id"] != private["id"] for e in _events(limit=500)["events"])
    assert _events(include_private=True, limit=500, entity_type="account", entity_id=private["id"])["count"] >= 1
    assert _events(account_id=private["id"])["count"] >= 1  # an explicit account always works


def test_prune_removes_old_rows_and_says_so():
    db = SessionLocal()
    try:
        now = entity_history.utcnow()
        db.add_all([
            EntityEvent(entity_type="account", entity_id=9001, action="create", source="ui", created_at=now - timedelta(days=400)),
            EntityEvent(entity_type="account", entity_id=9002, action="create", source="ui", created_at=now - timedelta(days=10)),
        ])
        db.commit()
        removed = entity_history.prune(db)
        assert removed >= 1
        assert db.query(EntityEvent).filter(EntityEvent.entity_id == 9001).count() == 0
        assert db.query(EntityEvent).filter(EntityEvent.entity_id == 9002).count() == 1
        marker = db.query(EntityEvent).filter(EntityEvent.entity_type == "history").order_by(EntityEvent.id.desc()).first()
        assert marker.changed_fields["pruned"] == removed and marker.source == "system"
        assert entity_history.prune(db) == 0  # nothing more to remove, no second marker
    finally:
        db.close()


def test_feature_flag_switches_writing_off():
    from app.features import set_enabled

    db = SessionLocal()
    try:
        set_enabled(db, "entity_history", False)
        entity_history.reset_flag_cache()
        before = db.query(EntityEvent).count()
        db.add(Account(name="History Off"))
        db.commit()
        assert db.query(EntityEvent).count() == before
    finally:
        set_enabled(db, "entity_history", True)
        entity_history.reset_flag_cache()
        db.close()
