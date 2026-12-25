"""End-to-end restore/encryption scenario through the REST API, on a private database.

Not collected by the normal run (the file name has no ``test_`` prefix): it replaces the database
file of its own process, so ``test_backup_restore_api.py`` starts it in a subprocess with its own
DATABASE_URL, key file and backup folder. Run by hand with
``DATABASE_URL=sqlite:////tmp/x.db BACKUP_KEY_FILE=/tmp/k.key pytest app/tests/scenario_backup_restore_api.py``.
"""
import logging
import os
import sqlite3
import sys

assert os.environ.get("DATABASE_URL", "").startswith("sqlite:///") and "BACKUP_KEY_FILE" in os.environ
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.notes as notes_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.db_backup import resolve_sqlite_path  # noqa: E402
from app.main import app  # noqa: E402
from app.services import restore_service  # noqa: E402

PASSPHRASE = "scenario passphrase 2026"
init_db()
client = TestClient(app)
BACKUP_DIR = os.path.join(os.path.dirname(resolve_sqlite_path()), "scenario-backups")


@pytest.fixture(autouse=True)
def _no_indexing(monkeypatch):
    monkeypatch.setattr(notes_api, "_upsert_note_embedding", lambda *a, **k: None)
    monkeypatch.setattr(notes_api, "schedule_note_embedding", lambda *a, **k: False)
    queued = []
    monkeypatch.setattr(restore_service, "requeue_search_index", lambda: queued.append(1) or 7)
    return queued


def _enable(flag, on=True):
    assert client.put(f"/api/admin/features/{flag}", json={"enabled": on}).status_code == 200


def _titles():
    accounts = client.get("/api/accounts", params={"limit": 500}).json()
    titles = []
    for account in accounts:
        titles += [n["title"] for n in client.get(f"/api/accounts/{account['id']}/notes", params={"limit": 200}).json()]
    return sorted(titles)


def _note(account_id, title):
    r = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": f"body of {title}", "tags": []})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _run_backup():
    r = client.post("/api/backup-settings/run")
    assert r.status_code == 200 and r.json()["success"], r.text
    return r.json()


def test_full_restore_and_encryption_flow(caplog):
    caplog.set_level(logging.DEBUG)
    seen = []  # every response body we look at, to prove the passphrase never comes back

    # ---- settings: backup folder; encryption is off until the flag and a passphrase exist
    r = client.put("/api/backup-settings", json={"backup_directory": BACKUP_DIR})
    assert r.status_code == 200, r.text
    settings = client.get("/api/backup-settings").json()
    assert settings["encrypt_backups"] is False and settings["key_configured"] is False
    assert settings["encryption_available"] is False and settings["restore_enabled"] is True
    assert client.put("/api/backup-settings/encryption", json={"enabled": True, "passphrase": PASSPHRASE}).status_code == 403

    # ---- data, then a plain backup
    account_id = client.post("/api/accounts", json={"name": "Restore Co"}).json()["id"]
    for title in ("Kept A", "Kept B"):
        _note(account_id, title)
    plain = _run_backup()["sqlite_backup"]
    assert plain.endswith(".db") and os.path.basename(plain).startswith("notes_")

    # ---- switch encryption on
    _enable("backup_encryption")
    short = client.put("/api/backup-settings/encryption", json={"enabled": True, "passphrase": "short"})
    assert short.status_code == 400 and "short" not in short.text.replace("at least", "")
    assert client.put("/api/backup-settings/encryption", json={"enabled": True}).status_code == 400  # no passphrase yet
    on = client.put("/api/backup-settings/encryption", json={"enabled": True, "passphrase": PASSPHRASE})
    assert on.status_code == 200, on.text
    seen.append(on.text)
    assert on.json()["encrypt_backups"] is True and on.json()["key_configured"] is True and on.json()["key_source"] == "file"
    assert PASSPHRASE not in on.text
    key_file = os.environ["BACKUP_KEY_FILE"]
    assert oct(os.stat(key_file).st_mode & 0o777) == "0o600" and not key_file.startswith(BACKUP_DIR)

    # ---- an encrypted backup of the state with Kept A, Kept B, Extra
    _note(account_id, "Extra")
    result = _run_backup()
    seen.append(str(result))
    encrypted_path = result["sqlite_backup"]
    assert encrypted_path.endswith(".db.enc")
    assert b"Kept A" not in open(encrypted_path, "rb").read()
    assert not [f for f in os.listdir(BACKUP_DIR) if f.endswith(".tmp")]

    listing = client.get("/api/backup-settings/list-backups", params={"verify": "true"}).json()
    seen.append(str(listing))
    by_name = {e["filename"]: e for e in listing}
    enc_name = os.path.basename(encrypted_path)
    assert by_name[enc_name]["encrypted"] is True and by_name[enc_name]["integrity"] == "encrypted"
    assert by_name[os.path.basename(plain)]["integrity"] == "ok" and by_name[os.path.basename(plain)]["restorable"]
    assert by_name[enc_name]["source"] == "backup"

    check = client.post("/api/backup-settings/verify", json={"filename": enc_name})  # stored key is used
    assert check.json()["ok"] is True, check.text
    bad = client.post("/api/backup-settings/verify", json={"filename": enc_name, "passphrase": "wrong passphrase here"})
    assert bad.json()["ok"] is False and "wrong passphrase here" not in bad.text

    # ---- state moves on after the backup
    _note(account_id, "Only After")
    other = client.post("/api/accounts", json={"name": "Created After"}).json()["id"]
    assert _titles() == ["Extra", "Kept A", "Kept B", "Only After"]

    # ---- guards: confirmation, names, flag
    assert client.post("/api/backup-settings/restore", json={"filename": enc_name}).status_code == 400
    for bad_name in ("../notes_2026-01-01.db", "/etc/passwd", "notes.db", "milvus_lite_2026-10-08.db"):
        r = client.post("/api/backup-settings/restore", json={"filename": bad_name, "confirm": True})
        assert r.status_code in (400, 404), (bad_name, r.text)
    assert client.post("/api/backup-settings/restore", json={"filename": "notes_1999-01-01.db", "confirm": True}).status_code == 404
    _enable("backup_restore", False)
    assert client.post("/api/backup-settings/restore", json={"filename": enc_name, "confirm": True}).status_code == 403
    _enable("backup_restore", True)
    assert _titles() == ["Extra", "Kept A", "Kept B", "Only After"]  # nothing happened so far

    # ---- wrong passphrase changes nothing (explicit passphrase beats the stored key)
    wrong = client.post("/api/backup-settings/restore", json={"filename": enc_name, "confirm": True, "passphrase": "definitely wrong"})
    assert wrong.status_code == 400 and "Nothing was changed" in wrong.text and "definitely wrong" not in wrong.text
    assert _titles() == ["Extra", "Kept A", "Kept B", "Only After"]

    # ---- requests wait (503) while a restore is swapping the file
    restore_service._state["in_progress"] = True
    try:
        assert client.get("/api/accounts").status_code == 503
        assert client.get("/api/backup-settings/restore/status").json()["in_progress"] is True
    finally:
        restore_service._state["in_progress"] = False

    # ---- the restore itself (encrypted backup, stored key)
    r = client.post("/api/backup-settings/restore", json={"filename": enc_name, "confirm": True})
    assert r.status_code == 200, r.text
    seen.append(r.text)
    report = r.json()
    assert report["success"] and report["encrypted"] and report["restored_from"] == enc_name
    assert report["before"]["notes"] == 4 and report["after"]["notes"] == 3 and report["backup_contents"]["notes"] == 3
    assert report["notes_queued_for_reindex"] == 7 and report["safety_copy_name"].startswith("notes.pre-restore-")
    assert _titles() == ["Extra", "Kept A", "Kept B"]
    names = [a["name"] for a in client.get("/api/accounts", params={"limit": 500}).json()]
    assert "Created After" not in names and "Restore Co" in names
    status = client.get("/api/backup-settings/restore/status").json()
    assert status["in_progress"] is False and status["last_report"]["restored_from"] == enc_name

    # backup settings survived (still our folder, still encrypting) and the app keeps working
    after = client.get("/api/backup-settings").json()
    assert after["backup_directory"] == BACKUP_DIR and after["encrypt_backups"] is True
    assert _note(account_id, "Written after restore")
    assert client.get("/api/index/health").status_code == 200

    # ---- undo: the safety copy holds the state before the restore
    safety = {e["filename"]: e for e in client.get("/api/backup-settings/list-backups").json() if e["source"] == "safety"}
    assert report["safety_copy_name"] in safety
    undo = client.post("/api/backup-settings/restore", json={"filename": report["safety_copy_name"], "source": "safety", "confirm": True})
    assert undo.status_code == 200, undo.text
    assert _titles() == ["Extra", "Kept A", "Kept B", "Only After"]
    assert "Created After" in [a["name"] for a in client.get("/api/accounts", params={"limit": 500}).json()]
    assert other  # id of the account that is back

    # ---- plain backup restore, and the real file is a valid database
    plain_name = os.path.basename(plain)
    plain_restore = client.post("/api/backup-settings/restore", json={"filename": plain_name, "confirm": True})
    assert plain_restore.status_code == 200 and plain_restore.json()["encrypted"] is False
    assert _titles() == ["Kept A", "Kept B"]
    conn = sqlite3.connect(resolve_sqlite_path())
    try:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("SELECT count(*) FROM schema_migrations WHERE status = 'applied'").fetchone()[0] >= 18
    finally:
        conn.close()

    # ---- the passphrase appeared in no response and no log line
    for text in seen:
        assert PASSPHRASE not in text
    assert PASSPHRASE not in caplog.text and "definitely wrong" not in caplog.text


def test_encrypted_backup_fails_instead_of_writing_a_plain_file_without_a_passphrase():
    _enable("backup_encryption")
    os.remove(os.environ["BACKUP_KEY_FILE"])
    before = set(os.listdir(BACKUP_DIR))
    r = client.post("/api/backup-settings/run")
    assert r.status_code == 200 and r.json()["success"] is False and "passphrase" in r.json()["message"].lower()
    assert set(os.listdir(BACKUP_DIR)) == before


def test_mcp_lists_backups_read_only():
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_list_backups", "arguments": {"verify": True}}})
    data = r.json()["result"]["structuredContent"]
    assert data["items"] and all("filepath" not in row for row in data["items"])
    assert any(row["encrypted"] for row in data["items"]) and any(row["source"] == "safety" for row in data["items"])


def test_restore_errors_do_not_show_folders_of_the_server(monkeypatch):
    """#270"""
    _enable("backup_restore")
    assert client.put("/api/backup-settings", json={"backup_directory": BACKUP_DIR, "backup_enabled": True}).status_code == 200
    broken = os.path.join(BACKUP_DIR, "notes_2026-12-24.db")
    with open(broken, "wb") as handle:
        handle.write(b"not a database" * 100)
    answer = client.post("/api/backup-settings/restore", json={"filename": "notes_2026-12-24.db", "confirm": True})
    assert answer.status_code == 400, answer.text
    assert "notes_2026-12-24.db" in answer.json()["detail"] and "/" not in answer.json()["detail"]

    def failed(path, live, *args, **kwargs):
        raise restore_service.RestoreFailed(f"The previous database is saved at {live}.before", safety_copy=f"{live}.before")

    monkeypatch.setattr(restore_service, "restore_backup", failed)
    answer = client.post("/api/backup-settings/restore", json={"filename": "notes_2026-12-24.db", "confirm": True})
    assert answer.status_code == 500 and answer.json()["detail"] == "The previous database is saved at notes.db.before"
