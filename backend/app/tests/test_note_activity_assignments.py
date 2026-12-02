import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "assignment_regression.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
import app.api.notes as notes_api  # noqa: E402


init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)


def _post(path: str, body: dict):
    return client.post(path, json=body)


def test_note_and_activity_accept_existing_people_outside_account_team():
    account_id = _post("/api/accounts", {"name": "Assignment Account"}).json()["id"]
    person_id = _post("/api/persons", {"name": "Jordan Blake"}).json()["id"]
    customer_id = _post("/api/customers", {"name": "Partner Contact"}).json()["id"]

    note_response = _post(
        f"/api/accounts/{account_id}/notes",
        {
            "title": "Assignment note",
            "content": "Discussed ownership.",
            "assigned_person_ids": [person_id],
            "customer_ids": [customer_id],
            "tags": [],
        },
    )

    assert note_response.status_code == 201, note_response.text
    note = note_response.json()
    assert [person["id"] for person in note["assigned_persons"]] == [person_id]
    assert [customer["id"] for customer in note["assigned_customers"]] == [customer_id]

    activity_response = _post(
        "/api/action-items",
        {
            "account_id": account_id,
            "title": "Follow up with Matthias",
            "assigned_person_ids": [person_id],
            "customer_ids": [customer_id],
            "note_ids": [note["id"]],
        },
    )

    assert activity_response.status_code == 201, activity_response.text
    activity = activity_response.json()
    assert activity["assigned_person_ids"] == [person_id]
    assert activity["customer_ids"] == [customer_id]


def test_note_assignment_rejects_unknown_people():
    account_id = _post("/api/accounts", {"name": "Unknown Assignment Account"}).json()["id"]

    response = _post(
        f"/api/accounts/{account_id}/notes",
        {
            "title": "Bad assignment",
            "assigned_person_ids": [999999],
            "tags": [],
        },
    )

    assert response.status_code == 404


def test_note_accepts_email_meeting_type():
    account_id = _post("/api/accounts", {"name": "Email Meeting Type Account"}).json()["id"]

    response = _post(
        f"/api/accounts/{account_id}/notes",
        {
            "title": "Email thread",
            "content": "Follow-up via email.",
            "meeting_type": "email",
            "tags": [],
        },
    )

    assert response.status_code == 201, response.text
    assert response.json()["meeting_type"] == "email"
