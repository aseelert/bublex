"""Storage info: which database, search index and backup folder this backend uses, and whether each is usable."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_storage_info.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app import config  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.backup_settings import BackupSettings  # noqa: E402
from app.services import storage_info  # noqa: E402

from app.db_backup import resolve_sqlite_path  # noqa: E402

init_db()
client = TestClient(app)
LIVE = resolve_sqlite_path()  # in a full run an earlier test module may have chosen the database first


def _point_at(monkeypatch, tmp_path, backups):
    data = tmp_path / "data"
    (data / "unstructured" / "milvus_data").mkdir(parents=True)
    (data / "unstructured" / "milvus_data" / "milvus_lite.db").write_bytes(b"x" * 10)
    monkeypatch.setattr(config, "DATA_DIR", data)
    monkeypatch.setattr(config, "MILVUS_DATA_PATH", str(data / "unstructured" / "milvus_data"))
    client.put("/api/backup-settings", json={"backup_directory": str(backups)})
    return data


def test_reports_the_live_database_index_and_backup_folder(tmp_path, monkeypatch):
    backups = tmp_path / "backups"
    backups.mkdir()
    _point_at(monkeypatch, tmp_path, backups)
    info = client.get("/api/admin/storage").json()
    db = info["database"]
    assert db["path"] == LIVE and db["exists"] and db["readable"] and db["writable"] and db["status"] == "ok"
    assert db["size_bytes"] > 0 and db["notes"] >= 0 and db["accounts"] >= 0
    assert db["migrations"]["state"] in ("ok", "applied") and db["migrations"]["applied_latest"] == db["migrations"]["expected_latest"]
    assert info["search_index"]["path"].endswith("milvus_lite.db") and info["search_index"]["status"] == "ok"
    assert info["search_index"]["in_data_folder"] is True
    assert info["backups"]["path"] == str(backups) and info["backups"]["status"] == "ok"
    assert info["code_folder"]["version"] and info["data_folder"]["source"] in ("default", "environment", "data_location_file")
    # the temp database lives outside the temp data folder: said plainly instead of silently
    assert db["in_data_folder"] is False and any("outside the data folder" in p for p in info["notices"])


def test_missing_and_read_only_folders_are_states_not_errors(tmp_path, monkeypatch):
    _point_at(monkeypatch, tmp_path, tmp_path / "not-there")
    info = client.get("/api/admin/storage").json()
    assert info["backups"]["status"] == "missing" and info["backups"]["writable"] is True  # the next backup creates it
    locked = tmp_path / "locked"
    locked.mkdir()
    os.chmod(locked, 0o500)
    try:
        assert os.geteuid() == 0 or client.put("/api/backup-settings", json={"backup_directory": str(locked)}).status_code == 400
        with SessionLocal() as db:  # a folder that became read-only after it was chosen
            db.get(BackupSettings, 1).backup_directory = str(locked)
            db.commit()
        info = client.get("/api/admin/storage").json()
        if os.geteuid() != 0:  # root ignores the mode bits
            assert info["backups"]["status"] == "read_only" and info["overall"] != "ok"
            assert any(p.startswith("Backups: read only") for p in info["problems"])
    finally:
        os.chmod(locked, 0o700)


def test_reveal_only_opens_known_locations(tmp_path, monkeypatch):
    calls = []
    monkeypatch.setattr(storage_info.platform, "system", lambda: "Darwin")
    monkeypatch.setattr(storage_info.subprocess, "run", lambda cmd, **kw: calls.append(cmd))
    _point_at(monkeypatch, tmp_path, tmp_path)
    assert client.post("/api/admin/storage/reveal", json={"target": "database"}).status_code == 200
    assert calls[-1] == ["open", "-R", LIVE]  # a file is selected in its folder
    assert client.post("/api/admin/storage/reveal", json={"target": "backups"}).status_code == 200
    assert calls[-1] == ["open", str(tmp_path)]
    assert client.post("/api/admin/storage/reveal", json={"target": "/etc"}).status_code == 400
    assert len(calls) == 2
    monkeypatch.setattr(storage_info.platform, "system", lambda: "Linux")
    assert client.post("/api/admin/storage/reveal", json={"target": "database"}).status_code == 400


def test_mcp_tool_is_read_only_and_matches_the_api():
    assert "bublex_get_storage_info" in mcp_api.TOOL_HANDLERS
    db = SessionLocal()
    try:
        out = mcp_api.TOOL_HANDLERS["bublex_get_storage_info"](db, {})
    finally:
        db.close()
    assert out["database"]["path"] == LIVE and "overall" in out
    assert "bublex_reveal" not in " ".join(mcp_api.TOOL_HANDLERS)  # opening Finder stays a UI action
