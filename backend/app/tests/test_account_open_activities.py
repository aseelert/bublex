"""Accounts report how many open activities they have (badge in the accounts sidebar)."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_account_open_activities.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def _item(account_id, title, **extra):
    response = client.post("/api/action-items", json={"account_id": account_id, "title": title, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def test_open_action_items_count_counts_open_and_in_progress_only():
    busy = client.post("/api/accounts", json={"name": "Busy"}).json()["id"]
    quiet = client.post("/api/accounts", json={"name": "Quiet"}).json()["id"]

    _item(busy, "open")
    started = _item(busy, "started")
    done = _item(busy, "done")
    cancelled = _item(busy, "cancelled")
    archived = _item(busy, "archived")
    client.put(f"/api/action-items/{started['id']}", json={"status": "in_progress"})
    client.put(f"/api/action-items/{done['id']}", json={"status": "completed"})
    client.put(f"/api/action-items/{cancelled['id']}", json={"status": "cancelled"})
    client.put(f"/api/action-items/{archived['id']}", json={"is_archived": True})
    _item(quiet, "finished")
    client.put(f"/api/action-items/{_item(quiet, 'x')['id']}", json={"status": "completed"})

    accounts = {a["id"]: a for a in client.get("/api/accounts").json()}
    assert accounts[busy]["open_action_items_count"] == 2  # open + in progress; completed, cancelled and archived do not count
    assert accounts[quiet]["open_action_items_count"] == 1

    assert client.get(f"/api/accounts/{busy}").json()["open_action_items_count"] == 2


def test_account_without_activities_has_zero_and_mcp_reports_it():
    empty = client.post("/api/accounts", json={"name": "Empty"}).json()["id"]
    assert {a["id"]: a for a in client.get("/api/accounts").json()}[empty]["open_action_items_count"] == 0
    with SessionLocal() as db:
        assert mcp_api._get_account(db, {"account_id": empty})["account"]["open_action_items_count"] == 0
