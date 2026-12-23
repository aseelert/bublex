"""Pinned notes: pin and unpin, filter and order of the list, MCP, and a deleted note takes its pin along."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_note_pins.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def _account(name):
    r = client.post("/api/accounts", json={"name": name})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _note(account_id, title):
    r = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": f"{title} text"})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _list(account_id, **params):
    r = client.get(f"/api/accounts/{account_id}/notes", params=params)
    assert r.status_code == 200, r.text
    return [n["id"] for n in r.json()]


def _pins():
    return {f["item_id"] for f in client.get("/api/favorites").json() if f["item_type"] == "note"}


def test_pin_and_unpin_is_repeatable_and_not_an_edit():
    note = _note(_account("Acme Retail Pin Test"), "Kickoff")
    before = client.get(f"/api/notes/{note}").json()
    assert before["is_pinned"] is False
    for _ in range(2):
        r = client.put(f"/api/notes/{note}/pin")
        assert r.status_code == 200 and r.json()["is_pinned"] is True
    after = client.get(f"/api/notes/{note}").json()
    assert after == {**before, "is_pinned": True, "embedding_ready": after["embedding_ready"], "embedding_status": after["embedding_status"]}
    # an edit answers with the pin and keeps it
    assert client.put(f"/api/notes/{note}", json={"title": "Kickoff 2"}).json()["is_pinned"] is True
    for _ in range(2):
        assert client.put(f"/api/notes/{note}/unpin").json()["is_pinned"] is False
    assert client.put("/api/notes/999999/pin").status_code == 404


def test_list_puts_pinned_notes_first_only_when_asked():
    acc = _account("Bluefield Energy Pin Test")
    first, second, third = _note(acc, "One"), _note(acc, "Two"), _note(acc, "Three")
    client.put(f"/api/notes/{first}/pin")
    assert _list(acc, sort="created") == [third, second, first]
    for sort in ("created", "updated", "position"):
        rest = [n for n in _list(acc, sort=sort) if n != first]
        assert _list(acc, sort=sort, pinned_first=True) == [first, *rest]
    assert _list(acc, sort="created", pinned_first=True, limit=1) == [first]
    assert _list(acc, pinned=True) == [first]
    assert set(_list(acc, pinned=False)) == {second, third}


def test_mcp_reads_and_changes_the_pin():
    acc = _account("Harbor Insurance Pin Test")
    note, other = _note(acc, "Pricing"), _note(acc, "Workshop")
    stamp = client.get(f"/api/notes/{note}").json()["updated_at"]
    with SessionLocal() as db:
        assert mcp_api._update_note(db, {"note_id": note, "is_pinned": True})["note"]["is_pinned"] is True
        rows = mcp_api._list_notes(db, {"account_id": acc, "pinned": True})["notes"]
        assert [(r["id"], r["is_pinned"]) for r in rows] == [(note, True)]
        assert [r["id"] for r in mcp_api._list_notes(db, {"account_id": acc, "pinned": False})["notes"]] == [other]
        assert client.get(f"/api/notes/{note}").json()["updated_at"] == stamp
        assert mcp_api._update_note(db, {"note_id": note, "is_pinned": False})["note"]["is_pinned"] is False


def test_deleting_a_note_or_its_account_removes_the_pin():
    acc = _account("Pin Cleanup Test")
    one, two, three = _note(acc, "One"), _note(acc, "Two"), _note(acc, "Three")
    for n in (one, two, three):
        client.put(f"/api/notes/{n}/pin")
    assert client.delete(f"/api/notes/{one}").status_code == 204
    with SessionLocal() as db:
        mcp_api._delete_note(db, {"note_id": two})
    assert _pins() & {one, two, three} == {three}
    assert client.delete(f"/api/accounts/{acc}").status_code == 204
    assert three not in _pins()
