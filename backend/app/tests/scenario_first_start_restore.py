"""First-start restore (listed backup and upload) through the REST API on a private empty database.

Not collected by the normal run: ``test_first_start_restore.py`` starts it in a subprocess (restoring replaces the database file).
"""
import io
import os
import shutil
import sqlite3
import sys

assert os.environ.get("DATABASE_URL", "").startswith("sqlite:///")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import config  # noqa: E402
from app.api import starter as starter_api  # noqa: E402
from app.backup_crypto import encrypt_file  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import restore_service  # noqa: E402

init_db()
client = TestClient(app)
EXAMPLE = str(starter_api.STARTER_DIR / "example.db")
PASS = "first start passphrase 1"


@pytest.fixture(autouse=True)
def _no_indexing(monkeypatch):
    monkeypatch.setattr(restore_service, "requeue_search_index", lambda: 0)


def _upload(data: bytes, **form):
    return client.post("/api/starter/restore-upload", files={"file": ("whatever.db", io.BytesIO(data))}, data=form)


def test_a_bad_file_changes_nothing():
    assert _upload(b"", confirm="true").status_code == 400
    bad = _upload(b"this is not a database" * 100, confirm="true")
    assert bad.status_code == 400
    assert bad.json()["detail"] == "Nothing was changed: \u201cwhatever.db\u201d is not a Bublex backup, or it is damaged."
    assert _upload(open(EXAMPLE, "rb").read(), confirm="false").status_code == 400  # needs confirm
    assert client.get("/api/starter").json()["is_empty"] is True


def test_too_large_upload_is_refused(monkeypatch):
    monkeypatch.setattr(config, "RESTORE_UPLOAD_MAX_MB", 0)
    assert _upload(b"x" * 10, confirm="true").status_code == 413


def test_flag_off_is_refused():
    client.put("/api/admin/features/backup_restore", json={"enabled": False})
    assert _upload(open(EXAMPLE, "rb").read(), confirm="true").status_code == 403
    client.put("/api/admin/features/backup_restore", json={"enabled": True})


def test_listed_backup_names_are_checked():
    assert client.post("/api/starter/restore-backup", json={"filename": "../x.db", "confirm": True}).status_code == 400
    assert client.post("/api/starter/restore-backup", json={"filename": "notes_2020-01-01.db", "confirm": True}).status_code == 404


def test_encrypted_needs_the_right_passphrase_then_restores_and_the_second_restore_is_refused(tmp_path):
    enc = tmp_path / "notes_2026-01-01.db.enc"
    encrypt_file(EXAMPLE, str(enc), PASS)
    data = enc.read_bytes()
    missing = _upload(data, confirm="true")
    assert missing.status_code == 400 and "passphrase" in missing.json()["detail"]
    wrong = _upload(data, confirm="true", passphrase="not the passphrase 99")
    assert wrong.status_code == 400 and "not the passphrase" not in wrong.text
    assert client.get("/api/starter").json()["is_empty"] is True
    ok = _upload(data, confirm="true", passphrase=PASS)
    assert ok.status_code == 200, ok.text
    assert PASS not in ok.text
    assert client.get("/api/starter").json()["is_empty"] is False
    assert len(client.get("/api/accounts").json()) >= 20
    refused = _upload(open(EXAMPLE, "rb").read(), confirm="true")
    assert refused.status_code == 409 and "already has data" in refused.json()["detail"]
    refused2 = client.post("/api/starter/restore-backup", json={"filename": "notes_2020-01-01.db", "confirm": True})
    assert refused2.status_code == 409
    assert not [n for n in os.listdir(os.path.dirname(os.environ["DATABASE_URL"].replace("sqlite:///", ""))) if n.startswith("bublex-upload")]
