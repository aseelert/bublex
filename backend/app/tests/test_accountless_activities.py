import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "accountless_activities.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
os.environ.pop("DEFAULT_ACTIVITY_ACCOUNT_NAME", None)
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def test_activity_without_account_lands_on_default_account():
    response = client.post("/api/action-items", json={"title": "Prepare team offsite"})
    assert response.status_code == 201, response.text
    activity = response.json()

    default = client.get("/api/action-items/default-account").json()
    assert default["name"] == "General Activities"
    assert activity["account_id"] == default["id"]

    # Explicit null behaves like an omitted account, and the default account is reused.
    again = client.post("/api/action-items", json={"title": "Another", "account_id": None}).json()
    assert again["account_id"] == default["id"]
    names = [a["name"] for a in client.get("/api/accounts").json()]
    assert names.count("General Activities") == 1


def test_account_based_activities_still_work_and_can_move_to_general():
    account = client.post("/api/accounts", json={"name": "Customer A"}).json()
    activity = client.post("/api/action-items", json={"title": "Call", "account_id": account["id"]}).json()
    assert activity["account_id"] == account["id"]

    assert client.post("/api/action-items", json={"title": "x", "account_id": 99999}).status_code == 404

    moved = client.put(f"/api/action-items/{activity['id']}", json={"account_id": None}).json()
    default = client.get("/api/action-items/default-account").json()
    assert moved["account_id"] == default["id"]

    listed = client.get("/api/action-items", params={"account_id": default["id"]}).json()
    assert activity["id"] in [item["id"] for item in listed]


def test_default_account_name_is_configurable_and_excluded_from_account_stats():
    os.environ["DEFAULT_ACTIVITY_ACCOUNT_NAME"] = "Internal Work"
    try:
        client.post("/api/action-items", json={"title": "Order badges"})  # the first one creates the account
        internal = client.get("/api/action-items/default-account").json()
        assert internal["name"] == "Internal Work"
        note = client.post(
            f"/api/accounts/{internal['id']}/notes",
            json={"title": "Internal note", "content": "x", "tags": []},
        )
        assert note.status_code == 201, note.text
        stats = client.get("/api/statistics/notes").json()
        assert "Internal Work" not in [row["account_name"] for row in stats["by_account"]]
    finally:
        os.environ.pop("DEFAULT_ACTIVITY_ACCOUNT_NAME", None)
