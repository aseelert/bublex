"""Moved notes and their activities, clearing note fields, the default account (#205, #206, #220, #223)."""
import os
import tempfile

os.environ["DATABASE_URL"] = "sqlite:///" + os.path.join(tempfile.mkdtemp(), "notes.db")

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.notifications import _plural  # noqa: E402

init_db()
client = TestClient(app)


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _note(account, **extra):
    return client.post(f"/api/accounts/{account}/notes", json={"title": "Kickoff", "content": "x", **extra}).json()["id"]


def _mcp(item, **args):
    with SessionLocal() as db:
        return mcp._update_action_item(db, {"action_item_id": item, **args})


def test_an_activity_keeps_a_note_that_was_moved_but_takes_no_other_note_of_that_account():
    old, new = _account("Acme Retail"), _account("Bluefield Energy")
    note, stranger = _note(old), _note(new)
    item = client.post("/api/action-items", json={"title": "Call", "account_id": old, "note_ids": [note]}).json()["id"]
    assert client.put(f"/api/notes/{note}", json={"account_id": new}).status_code == 200

    saved = client.put(f"/api/action-items/{item}", json={"title": "Call back", "account_id": old, "note_ids": [note]})
    assert saved.status_code == 200 and saved.json()["note_ids"] == [note]
    assert client.put(f"/api/action-items/{item}", json={"note_ids": [note, stranger]}).status_code == 400
    assert client.get(f"/api/action-items/{item}").json()["note_ids"] == [note]  # the refused save changed nothing

    assert _mcp(item, note_ids=[note])["action_item"]["title"] == "Call back"
    with pytest.raises(ValueError, match="do not belong"):
        _mcp(item, note_ids=[stranger])


def test_city_address_and_due_date_of_a_note_can_be_cleared():
    note = _note(_account("Harbor Insurance"), meeting_type="onsite", location_city="Bonn", location_address="Am Markt 1", due_date="2026-10-01")
    cleared = client.put(f"/api/notes/{note}", json={"location_city": None, "location_address": None, "due_date": None})
    assert cleared.status_code == 200, cleared.text
    assert [cleared.json()[k] for k in ("location_city", "location_address", "due_date")] == [None, None, None]


def test_asking_for_the_default_account_creates_nothing(monkeypatch):
    monkeypatch.setenv("DEFAULT_ACTIVITY_ACCOUNT_NAME", "Team work")
    before = len(client.get("/api/accounts").json())
    assert client.get("/api/action-items/default-account").json() == {"id": None, "name": "Team work"}
    assert len(client.get("/api/accounts").json()) == before
    item = client.post("/api/action-items", json={"title": "Order badges", "account_id": None}).json()
    assert client.get("/api/action-items/default-account").json() == {"id": item["account_id"], "name": "Team work"}


def test_plural():
    assert [_plural(n, w) for n, w in ((1, "activity"), (5, "completed activity"), (2, "day"), (0, "note"))] == [
        "1 activity", "5 completed activities", "2 days", "0 notes"]
