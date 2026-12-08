"""Bulk actions: REST /notes/bulk, /action-items/bulk, /accounts/bulk and the MCP tools (no schema change)."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_bulk_actions.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Account, ActionItem, Note, NoteTag, Person  # noqa: E402
import app.services.embedding_queue as eq  # noqa: E402

init_db()
QUEUED = []
client = TestClient(app)


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _queue_spy(monkeypatch):
    """Other test modules replace this function at import time, so patch it per test."""
    monkeypatch.setattr(eq, "schedule_note_embedding", lambda note_id, db=None: QUEUED.append(note_id) or True)


_BASE = {}


def _seed(n=3):
    """Fresh notes and activities; the accounts and the person are created once (other modules list accounts with a limit)."""
    db = SessionLocal()
    try:
        if not _BASE:
            acc = Account(name="Bulk Acme Retail")
            other = Account(name="Bulk Harbor Insurance")
            person = Person(name="Priya Nair")
            db.add_all([acc, other, person]); db.flush()
            _BASE.update(acc=acc.id, other=other.id, person=person.id)
        acc, other, person = (type("R", (), {"id": _BASE[k]}) for k in ("acc", "other", "person"))
        notes = [Note(account_id=acc.id, title=f"N{i}", content="secret body", is_sensitive=(i == 0)) for i in range(n)]
        acts = [ActionItem(account_id=acc.id, title=f"A{i}") for i in range(n)]
        db.add_all(notes + acts); db.commit()
        return dict(acc=acc.id, other=other.id, person=person.id, notes=[x.id for x in notes], acts=[x.id for x in acts])
    finally:
        db.close()


def _post(path, body, **kw):
    return client.post(f"/api/{path}", json=body, **kw)


def test_notes_archive_tag_assign_move_and_partial_failure():
    s = _seed()
    ids = s["notes"] + [999999]
    r = _post("notes/bulk", {"ids": ids, "action": "archive"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] == 3 and body["failed"] == 1 and body["total"] == 4
    assert [x for x in body["results"] if x["status"] == "failed"][0]["id"] == 999999
    assert "secret" not in r.text
    db = SessionLocal()
    assert all(db.query(Note).get(i).is_archived for i in s["notes"])
    db.close()
    assert _post("notes/bulk", {"ids": s["notes"], "action": "unarchive"}).json()["ok"] == 3
    QUEUED.clear()
    assert _post("notes/bulk", {"ids": s["notes"], "action": "add_tag", "tag": "q4"}).json()["ok"] == 3
    assert sorted(QUEUED) == sorted(s["notes"])
    again = _post("notes/bulk", {"ids": s["notes"], "action": "add_tag", "tag": "q4"}).json()
    assert all(not x["changed"] for x in again["results"])
    assert _post("notes/bulk", {"ids": s["notes"], "action": "remove_tag", "tag": "q4"}).json()["ok"] == 3
    assert _post("notes/bulk", {"ids": s["notes"], "action": "assign_person", "person_id": s["person"]}).json()["ok"] == 3
    assert _post("notes/bulk", {"ids": s["notes"], "action": "unassign_person", "person_id": s["person"]}).json()["ok"] == 3
    assert _post("notes/bulk", {"ids": s["notes"], "action": "move", "account_id": s["other"]}).json()["ok"] == 3
    db = SessionLocal()
    assert {db.query(Note).get(i).account_id for i in s["notes"]} == {s["other"]}
    db.close()


def test_notes_audit_tag_kept_and_validation_errors():
    s = _seed(1)
    db = SessionLocal(); db.add(NoteTag(note_id=s["notes"][0], tag_name="bublex:audit")); db.commit(); db.close()
    r = _post("notes/bulk", {"ids": s["notes"], "action": "remove_tag", "tag": "bublex:audit"}).json()
    assert r["failed"] == 1
    assert _post("notes/bulk", {"ids": s["notes"], "action": "explode"}).status_code == 422
    assert _post("notes/bulk", {"ids": s["notes"], "action": "add_tag"}).status_code == 422
    assert _post("notes/bulk", {"ids": s["notes"], "action": "move", "account_id": 987654}).status_code == 422
    assert _post("notes/bulk", {"ids": [], "action": "archive"}).status_code == 422


def test_cap_of_200():
    ids = list(range(1, 202))
    assert _post("notes/bulk", {"ids": ids, "action": "archive"}).status_code == 422
    assert _post("action-items/bulk", {"ids": ids, "action": "archive"}).status_code == 422
    ok = _post("notes/bulk", {"ids": list(range(1, 201)), "action": "archive", "dry_run": True})
    assert ok.status_code == 200 and ok.json()["total"] == 200


def test_dry_run_writes_nothing():
    s = _seed()
    r = _post("notes/bulk", {"ids": s["notes"], "action": "archive", "dry_run": True}).json()
    assert r["dry_run"] and r["ok"] == 3
    db = SessionLocal()
    assert not any(db.query(Note).get(i).is_archived for i in s["notes"])
    db.close()


def test_idempotency_key_replays():
    s = _seed()
    h = {"Idempotency-Key": "k-" + os.urandom(3).hex()}
    first = _post("notes/bulk", {"ids": s["notes"], "action": "add_tag", "tag": "once"}, headers=h).json()
    second = _post("notes/bulk", {"ids": s["notes"], "action": "add_tag", "tag": "once"}, headers=h).json()
    assert second["replayed"] is True and second["results"] == first["results"]


def test_action_items_bulk():
    s = _seed()
    ids = s["acts"]
    assert _post("action-items/bulk", {"ids": ids, "action": "set_status", "status": "completed"}).json()["ok"] == 3
    db = SessionLocal()
    assert db.query(ActionItem).get(ids[0]).completed_at is not None
    db.close()
    assert _post("action-items/bulk", {"ids": ids, "action": "set_status", "status": "nope"}).status_code == 422
    assert _post("action-items/bulk", {"ids": ids, "action": "set_due_date", "due_date": "2026-12-24"}).json()["ok"] == 3
    assert _post("action-items/bulk", {"ids": ids, "action": "set_due_date", "due_date": None}).json()["ok"] == 3
    assert _post("action-items/bulk", {"ids": ids, "action": "assign_person", "person_id": s["person"]}).json()["ok"] == 3
    assert _post("action-items/bulk", {"ids": ids, "action": "unassign_person", "person_id": s["person"]}).json()["ok"] == 3
    assert _post("action-items/bulk", {"ids": ids, "action": "move", "account_id": s["other"]}).json()["ok"] == 3
    r = _post("action-items/bulk", {"ids": ids + [999999], "action": "archive"}).json()
    assert r["ok"] == 3 and r["failed"] == 1
    db = SessionLocal()
    assert all(db.query(ActionItem).get(i).is_archived for i in ids)
    db.close()
    assert _post("action-items/bulk", {"ids": ids, "action": "unarchive"}).json()["ok"] == 3


def test_accounts_bulk_archive_restore():
    s = _seed()
    r = _post("accounts/bulk", {"ids": [s["acc"], s["other"]], "action": "archive"}).json()
    assert r["ok"] == 2
    assert _post("accounts/bulk", {"ids": [s["acc"], s["other"]], "action": "restore"}).json()["ok"] == 2
    assert _post("accounts/bulk", {"ids": [s["acc"]], "action": "x"}).status_code == 422


def _mcp(name, arguments):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}})
    payload = r.json()
    if "result" not in payload:
        return payload["error"]["message"]
    res = payload["result"]
    return res.get("structuredContent") or res["content"][0]["text"]


def test_mcp_tools():
    s = _seed()
    dry = _mcp("bublex_bulk_update_notes", {"note_ids": s["notes"] + [999999], "action": "archive", "dry_run": True})
    assert dry["dry_run"] and dry["ok"] == 3 and dry["failures"] == [{"id": 999999, "reason": "Note not found"}]
    assert "secret" not in str(dry)
    done = _mcp("bublex_bulk_update_notes", {"note_ids": s["notes"], "action": "add_tag", "tag": "mcp"})
    assert sorted(done["changed_ids"]) == sorted(s["notes"])
    acts = _mcp("bublex_bulk_update_action_items", {"action_item_ids": s["acts"], "action": "set_status", "status": "cancelled"})
    assert acts["ok"] == 3
    assert "must be one of" in _mcp("bublex_bulk_update_notes", {"note_ids": s["notes"], "action": "zap"})
    assert "At most 200" in _mcp("bublex_bulk_update_notes", {"note_ids": list(range(1, 202)), "action": "archive"})
