import os
import sys
import tempfile
from datetime import datetime, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "note_versions_regression.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note_version import NoteVersion  # noqa: E402
import app.api.notes as notes_api  # noqa: E402


init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)


def _new_note(content="v0", **extra):
    account_id = client.post("/api/accounts", json={"name": f"Versions {os.urandom(4).hex()}"}).json()["id"]
    response = client.post(
        f"/api/accounts/{account_id}/notes",
        json={"title": "Versioned", "content": content, "tags": [], **extra},
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _edit(note_id, **body):
    response = client.put(f"/api/notes/{note_id}", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def _versions(note_id):
    return client.get(f"/api/notes/{note_id}/versions").json()["versions"]


def _age_versions(note_id, seconds=300):
    """Make existing versions look older than the throttle window."""
    db = SessionLocal()
    try:
        for v in db.query(NoteVersion).filter(NoteVersion.note_id == note_id):
            v.created_at = datetime.utcnow() - timedelta(seconds=seconds)
        db.commit()
    finally:
        db.close()


def test_quick_edits_create_a_single_version_of_the_previous_state():
    note_id = _new_note("v0")
    _edit(note_id, content="v1")
    _edit(note_id, content="v2")

    versions = _versions(note_id)
    assert len(versions) == 1
    assert versions[0]["content"] == "v0"
    assert versions[0]["title"] == "Versioned"


def test_edit_after_throttle_window_creates_another_version():
    note_id = _new_note("v0")
    _edit(note_id, content="v1")
    _age_versions(note_id)
    _edit(note_id, content="v2")

    versions = _versions(note_id)
    assert [v["version_number"] for v in versions] == [2, 1]
    assert [v["content"] for v in versions] == ["v1", "v0"]


def test_keep_my_version_always_keeps_the_replaced_text():
    """#188: the other window's save made a history entry seconds ago, so the 90-second throttle would skip this one."""
    note_id = _new_note("v0")
    _edit(note_id, content="text of the other window")
    _edit(note_id, content="my text", overwrite=True)
    assert [v["content"] for v in _versions(note_id)] == ["text of the other window", "v0"]
    _edit(note_id, content="my text", overwrite=True)  # nothing replaced: no entry
    assert len(_versions(note_id)) == 2


def test_unchanged_save_creates_no_version():
    note_id = _new_note("same")
    _edit(note_id, title="Versioned", content="same")
    _edit(note_id, tags=["x"])  # metadata only
    assert _versions(note_id) == []


def test_mcp_shortening_saves_the_latest_full_note_within_the_version_window(monkeypatch):
    note_id = _new_note("Original workshop notes.")
    monkeypatch.setattr(mcp_api, "_refresh_embedding", lambda *args, **kwargs: False)
    with SessionLocal() as db:
        mcp_api._update_note(db, {"note_id": note_id, "add_update": "First review: the catalog is ready."})
        full = mcp_api._update_note(db, {"note_id": note_id, "add_update": "Second review: replay is still open."})["note"]["content"]
        mcp_api._update_note(db, {"note_id": note_id, "content": "## Summary\n\nCatalog ready. Replay open."})
    versions = _versions(note_id)
    assert versions[0]["content"] == full
    assert versions[1]["content"] == "Original workshop notes."


def test_title_change_alone_is_versioned():
    note_id = _new_note("body")
    _edit(note_id, title="Renamed")
    versions = _versions(note_id)
    assert len(versions) == 1
    assert versions[0]["title"] == "Versioned"


def test_sensitive_note_is_snapshotted_as_is():
    note_id = _new_note("secret text", is_sensitive=True)
    _edit(note_id, content="changed secret")
    versions = _versions(note_id)
    assert len(versions) == 1
    assert versions[0]["content"] == "secret text"


def test_restore_works_and_snapshots_current_state():
    note_id = _new_note("v0")
    _edit(note_id, content="v1")  # version 1 = "v0"
    response = client.post(f"/api/notes/{note_id}/versions/1/restore")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["note"]["content"] == "v0"
    assert body["new_version_number"] == 2

    versions = _versions(note_id)
    assert [v["content"] for v in versions] == ["v1", "v0"]


def test_versions_are_capped_but_first_version_is_kept():
    note_id = _new_note("c0")
    for i in range(1, 56):
        _age_versions(note_id)
        _edit(note_id, content=f"c{i}")

    response = client.get(f"/api/notes/{note_id}/versions", params={"limit": 200})
    versions = response.json()["versions"]
    numbers = [v["version_number"] for v in versions]
    assert len(versions) == 51  # newest 50 + the first
    assert numbers[0] == 55 and numbers[-1] == 1
    assert versions[-1]["content"] == "c0"


def test_update_missing_note_is_404_not_500():
    response = client.put("/api/notes/99999999", json={"content": "x"})
    assert response.status_code == 404, response.text


# --- review follow-ups: MCP cap, cleanup never deletes the version in use, robust numbering ---

import pytest  # noqa: E402
from sqlalchemy import text  # noqa: E402
from sqlalchemy.exc import IntegrityError  # noqa: E402

import app.api.mcp as mcp_api  # noqa: E402
import app.api.note_versions as nv_api  # noqa: E402
from app.models.note import Note as NoteModel  # noqa: E402


def _seed_versions(note_id, count):
    """Insert versions 1..count directly (old enough to be outside the throttle window)."""
    db = SessionLocal()
    try:
        for n in range(1, count + 1):
            db.add(NoteVersion(
                note_id=note_id, version_number=n, title="Versioned", content=f"seed{n}",
                created_by="test", created_at=datetime.utcnow() - timedelta(hours=2),
            ))
        db.commit()
    finally:
        db.close()


def _version_numbers(note_id):
    db = SessionLocal()
    try:
        return sorted(v.version_number for v in db.query(NoteVersion).filter(NoteVersion.note_id == note_id))
    finally:
        db.close()


def test_mcp_update_applies_the_version_cap():
    mcp_api._refresh_embedding = lambda *a, **k: False
    note_id = _new_note("m0")
    _seed_versions(note_id, 51)  # 1 (first) + 2..51 = the newest 50 already

    db = SessionLocal()
    try:
        mcp_api._update_note(db, {"note_id": note_id, "content": "m1"})
    finally:
        db.close()

    numbers = _version_numbers(note_id)
    assert numbers[-1] == 52
    assert len(numbers) == 51  # newest 50 + the first; version 2 was pruned
    assert numbers[0] == 1 and 2 not in numbers
    newest = client.get(f"/api/notes/{note_id}/versions/52").json()
    assert newest["created_by"] == "mcp" and newest["content"] == "m0"


def test_restore_keeps_the_version_being_restored_even_if_oldest_outside_cap():
    note_id = _new_note("r0")
    _seed_versions(note_id, 51)  # restoring 2 creates 52 -> 2 falls outside the newest 50

    response = client.post(f"/api/notes/{note_id}/versions/2/restore")
    assert response.status_code == 200, response.text
    assert response.json()["note"]["content"] == "seed2"
    assert response.json()["new_version_number"] == 52

    numbers = _version_numbers(note_id)
    assert 1 in numbers and 2 in numbers and 52 in numbers
    assert client.get(f"/api/notes/{note_id}/versions/2").status_code == 200


def test_cleanup_never_deletes_protected_versions():
    note_id = _new_note("p0")
    _seed_versions(note_id, 60)
    db = SessionLocal()
    try:
        protected = db.query(NoteVersion).filter(
            NoteVersion.note_id == note_id, NoteVersion.version_number == 5
        ).one().id
        nv_api.cleanup_old_versions(note_id, db, keep=10, protect_ids={protected})
        db.commit()
    finally:
        db.close()
    assert _version_numbers(note_id) == [1, 5] + list(range(51, 61))


def test_version_numbers_stay_sequential_across_sessions():
    note_id = _new_note("s0")
    s1, s2 = SessionLocal(), SessionLocal()
    try:
        n1 = s1.query(NoteModel).filter(NoteModel.id == note_id).one()
        n2 = s2.query(NoteModel).filter(NoteModel.id == note_id).one()
        v1 = nv_api.create_note_version(n1, s1)
        s1.commit()
        v2 = nv_api.create_note_version(n2, s2)  # number is allocated inside the INSERT, not from a stale read
        s2.commit()
        assert (v1.version_number, v2.version_number) == (1, 2)
    finally:
        s1.close()
        s2.close()


def test_version_number_collision_is_retried_once_on_integrity_error():
    note_id = _new_note("u0")
    _seed_versions(note_id, 3)
    db = SessionLocal()
    real = nv_api._next_version_number_expr
    calls = []

    def stale_first(nid):
        calls.append(nid)
        return 3 if len(calls) == 1 else real(nid)  # simulate a concurrent writer winning number 3 first

    try:
        db.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ux_test_note_version ON note_versions (note_id, version_number)"))
        db.commit()
        nv_api._next_version_number_expr = stale_first
        note = db.query(NoteModel).filter(NoteModel.id == note_id).one()
        version = nv_api.create_note_version(note, db)
        db.commit()
        assert len(calls) == 2
        assert version.version_number == 4
        assert _version_numbers(note_id) == [1, 2, 3, 4]

        # A second consecutive collision is surfaced, not swallowed.
        nv_api._next_version_number_expr = lambda nid: 4
        with pytest.raises(IntegrityError):
            nv_api.create_note_version(note, db)
        db.rollback()
    finally:
        nv_api._next_version_number_expr = real
        db.execute(text("DROP INDEX IF EXISTS ux_test_note_version"))
        db.commit()
        db.close()
