"""Archiving activities (action items) and recurring templates: hidden by default, kept, restorable."""
import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_activity_archiving.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.services.recurring_action_items_service import generate_action_items_from_recurring  # noqa: E402

init_db()
client = TestClient(app)


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _item(account_id, title, **extra):
    response = client.post("/api/action-items", json={"account_id": account_id, "title": title, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def _ids(**params):
    return {i["id"] for i in client.get("/api/action-items", params={"limit": 500, **params}).json()}


def _call(name, arguments=None):
    response = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}},
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert "error" not in payload, payload
    return payload["result"]["structuredContent"]


def test_new_activities_are_not_archived():
    item = _item(_account("Fresh"), "Call back")
    assert item["is_archived"] is False and item["archived_at"] is None


def test_archive_hides_from_lists_and_unarchive_restores():
    account_id = _account("Lists")
    keep = _item(account_id, "Keep")
    gone = _item(account_id, "Archive me")

    archived = client.put(f"/api/action-items/{gone['id']}/archive")
    assert archived.status_code == 200, archived.text
    assert archived.json()["is_archived"] is True and archived.json()["archived_at"]

    # hidden by default, also when filtering by account
    assert _ids(account_id=account_id) == {keep["id"]}
    # include_archived returns both, archived=true only the archived one, archived=false only active
    assert _ids(account_id=account_id, include_archived=True) == {keep["id"], gone["id"]}
    assert _ids(account_id=account_id, archived=True) == {gone["id"]}
    assert _ids(account_id=account_id, archived=False, include_archived=True) == {keep["id"]}
    # still reachable by id
    assert client.get(f"/api/action-items/{gone['id']}").json()["is_archived"] is True

    restored = client.put(f"/api/action-items/{gone['id']}/unarchive").json()
    assert restored["is_archived"] is False and restored["archived_at"] is None
    assert _ids(account_id=account_id) == {keep["id"], gone["id"]}

    assert client.put("/api/action-items/999999/archive").status_code == 404
    assert client.put("/api/action-items/999999/unarchive").status_code == 404


def test_archiving_is_independent_of_status_and_keeps_updated_at():
    account_id = _account("Status")
    done = _item(account_id, "Done thing", status="completed")
    open_item = _item(account_id, "Open thing")

    for item in (done, open_item):
        archived = client.put(f"/api/action-items/{item['id']}/archive").json()
        assert archived["is_archived"] is True
        assert archived["status"] == item["status"]
        # updated_at drives "completed in period" in reports, so archiving must not move it
        assert archived["updated_at"] == item["updated_at"]
    assert _ids(account_id=account_id) == set()

    # status filter combines with the archive filter
    assert _ids(account_id=account_id, archived=True, status="completed") == {done["id"]}


def test_update_endpoint_can_archive_and_unarchive():
    account_id = _account("Update")
    item = _item(account_id, "Edit me")

    updated = client.put(f"/api/action-items/{item['id']}", json={"is_archived": True, "title": "Edited"}).json()
    assert updated["is_archived"] is True and updated["archived_at"] and updated["title"] == "Edited"

    # an unrelated edit leaves the archive state alone
    again = client.put(f"/api/action-items/{item['id']}", json={"status": "completed"}).json()
    assert again["is_archived"] is True and again["archived_at"] == updated["archived_at"]

    back = client.put(f"/api/action-items/{item['id']}", json={"is_archived": False}).json()
    assert back["is_archived"] is False and back["archived_at"] is None


def test_overdue_is_not_reported_for_archived_activities_via_mcp():
    account_id = _account("Overdue")
    yesterday = (date.today() - timedelta(days=3)).isoformat()
    late = _item(account_id, "Late one", due_date=yesterday)
    late_archived = _item(account_id, "Late archived", due_date=yesterday)
    client.put(f"/api/action-items/{late_archived['id']}/archive")

    rows = _call("bublex_list_action_items", {"account_id": account_id, "overdue": True})["action_items"]
    assert [r["id"] for r in rows] == [late["id"]]


def test_mcp_list_filter_and_update_field():
    account_id = _account("Mcp")
    first = _item(account_id, "One")
    second = _item(account_id, "Two")

    updated = _call("bublex_update_action_item", {"action_item_id": second["id"], "is_archived": True})["action_item"]
    assert updated["is_archived"] is True and updated["archived_at"]
    assert updated["updated_at"] == second["updated_at"]

    default = _call("bublex_list_action_items", {"account_id": account_id})["action_items"]
    assert [r["id"] for r in default] == [first["id"]]
    both = _call("bublex_list_action_items", {"account_id": account_id, "include_archived": True})["action_items"]
    assert {r["id"] for r in both} == {first["id"], second["id"]}
    only = _call("bublex_list_action_items", {"account_id": account_id, "archived": True, "compact": False})["action_items"]
    assert [r["id"] for r in only] == [second["id"]] and only[0]["is_archived"] is True

    restored = _call("bublex_update_action_item", {"action_item_id": second["id"], "is_archived": False})["action_item"]
    assert restored["is_archived"] is False and restored["archived_at"] is None


def test_overview_counts_and_account_page_counts_skip_archived():
    account_id = _account("Counts")
    _item(account_id, "Open")
    archived = _item(account_id, "Archived open")
    client.put(f"/api/action-items/{archived['id']}/archive")

    overview = _call("bublex_get_account_overview", {"account_id": account_id})
    assert overview["counts"]["activities"]["open"] == 1 and overview["counts"]["activities"]["total"] == 1
    assert [a["title"] for a in overview["activities"]] == ["Open"]

    accounts = _call("bublex_list_accounts", {})["accounts"]
    assert next(a for a in accounts if a["id"] == account_id)["action_items_count"] == 1


def test_statistics_open_counts_skip_archived():
    account_id = _account("Stats")
    before = client.get("/api/statistics/overview", params={"account_ids": str(account_id)}).json()
    assert before["action_items_open"] == 0

    keep = _item(account_id, "Counts")
    gone = _item(account_id, "Hidden")
    started = _item(account_id, "Working", status="in_progress")
    client.put(f"/api/action-items/{gone['id']}/archive")
    client.put(f"/api/action-items/{started['id']}/archive")

    stats = client.get("/api/statistics/overview", params={"account_ids": str(account_id)}).json()
    assert stats["action_items_open"] == 1 and stats["action_items_in_progress"] == 0
    # one shared definition (services/counts.py): the total is what is not archived, archived ones are listed apart
    assert stats["total_action_items"] == 1
    assert stats["action_items_archived"] == 2

    recent = client.get("/api/statistics/recent-activity", params={"account_ids": str(account_id)}).json()
    text_blob = str(recent)
    assert keep["title"] in text_blob and gone["title"] not in text_blob


def _template(account_id, title):
    response = client.post(
        "/api/recurring-action-items",
        json={
            "account_id": account_id,
            "title": title,
            "recurrence_pattern": "weekly",
            "next_generation_date": date.today().isoformat(),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_archived_recurring_template_stops_generating_but_keeps_history():
    account_id = _account("Recurring")
    template = _template(account_id, "Weekly sync")
    assert template["is_archived"] is False

    assert generate_action_items_from_recurring() >= 1
    with SessionLocal() as db:
        generated = db.query(ActionItem).filter(ActionItem.parent_recurring_id == template["id"]).all()
        assert len(generated) == 1
        generated_id = generated[0].id

    # make it due again, then archive: nothing is generated and the earlier activity stays
    with SessionLocal() as db:
        db.execute(
            text("UPDATE recurring_action_items SET next_generation_date = :d WHERE id = :id"),
            {"d": date.today().isoformat(), "id": template["id"]},
        )
        db.commit()
    due_ids = {t["id"] for t in client.get("/api/recurring-action-items/due/today").json()}
    assert template["id"] in due_ids

    archived = client.patch(f"/api/recurring-action-items/{template['id']}", json={"is_archived": True}).json()
    assert archived["is_archived"] is True

    assert template["id"] not in {t["id"] for t in client.get("/api/recurring-action-items/due/today").json()}
    generate_action_items_from_recurring()
    with SessionLocal() as db:
        assert db.query(ActionItem).filter(ActionItem.parent_recurring_id == template["id"]).count() == 1
        assert db.query(ActionItem).filter(ActionItem.id == generated_id).first() is not None
    # the generated activity is a normal, visible activity
    assert generated_id in _ids(account_id=account_id)

    # template list: hidden by default, filterable
    listed = {t["id"] for t in client.get("/api/recurring-action-items", params={"account_id": account_id}).json()}
    assert template["id"] not in listed
    shown = client.get("/api/recurring-action-items", params={"account_id": account_id, "include_archived": True}).json()
    assert template["id"] in {t["id"] for t in shown}
    only = client.get("/api/recurring-action-items", params={"account_id": account_id, "archived": True}).json()
    assert [t["id"] for t in only] == [template["id"]]

    # unarchive: generation resumes
    client.patch(f"/api/recurring-action-items/{template['id']}", json={"is_archived": False})
    assert template["id"] in {t["id"] for t in client.get("/api/recurring-action-items/due/today").json()}


def test_mcp_recurring_archive_flag():
    account_id = _account("McpRecurring")
    created = _call(
        "bublex_create_recurring_action_item",
        {"account_id": account_id, "title": "Monthly review", "recurrence_pattern": "monthly"},
    )["recurring_action_item"]
    assert created["is_archived"] is False

    updated = _call("bublex_update_recurring_action_item", {"recurring_action_item_id": created["id"], "is_archived": True})
    assert updated["recurring_action_item"]["is_archived"] is True

    assert _call("bublex_list_recurring_action_items", {"account_id": account_id})["recurring_action_items"] == []
    listed = _call("bublex_list_recurring_action_items", {"account_id": account_id, "include_archived": True})
    assert [t["id"] for t in listed["recurring_action_items"]] == [created["id"]]
