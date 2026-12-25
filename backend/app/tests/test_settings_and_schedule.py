"""Backup and AI settings: the saved time drives the schedule, bad values are refused, and two first requests at once
both get the settings (#192, #193, #194, #195, #202, #222, #241, #248)."""
import pytest
import schedule
from fastapi.testclient import TestClient
from sqlalchemy import event

from app import config
from app.api import ai_settings as ai_settings_api
from app.api import backup_settings as backup_api
from app.database import SessionLocal, init_db
from app.main import app
from app.models.ai_settings import AISettings
from app.models.backup_settings import BackupSettings
from app.services import backup_schedule

init_db()
client = TestClient(app)
URL = "/api/backup-settings"


@pytest.fixture(autouse=True)
def own_settings(monkeypatch):
    """Every test starts without saved settings and leaves the shared database as it was."""
    monkeypatch.setattr(backup_schedule, "_scheduled", None)
    saved = []
    with SessionLocal() as db:
        for model in (BackupSettings, AISettings):
            row = db.get(model, 1)
            if row is not None:
                saved.append((model, {c.name: getattr(row, c.name) for c in model.__table__.columns}))
                db.delete(row)
        db.commit()
    yield
    schedule.clear(backup_schedule.TAG)
    with SessionLocal() as db:
        for model in (BackupSettings, AISettings):
            db.query(model).delete()
        for model, values in saved:
            db.add(model(**values))
        db.commit()


def _planned():
    return [job.at_time.strftime("%H:%M") for job in schedule.get_jobs(backup_schedule.TAG)]


def _job():
    pass


def test_daily_backup_follows_the_saved_time():
    backup_schedule.sync(_job)
    assert _planned() == [config.BACKUP_TIME]
    backup_schedule.wake.clear()
    assert client.put(URL, json={"backup_time": "5:15"}).json()["backup_time"] == "05:15"
    assert backup_schedule.wake.is_set()
    backup_schedule.sync(_job)
    backup_schedule.sync(_job)
    assert _planned() == ["05:15"]
    with SessionLocal() as db:  # a value an older version accepted
        db.get(BackupSettings, 1).backup_time = "xx"
        db.commit()
    backup_schedule.sync(_job)
    assert _planned() == [config.BACKUP_TIME]


@pytest.mark.parametrize("days,status", [(0, 422), (1, 200), (365, 200), (366, 422), (9999, 422)])
def test_retention_range(days, status):
    assert client.put(URL, json={"retention_days": days}).status_code == status


def test_a_longer_retention_saved_earlier_does_not_block_the_other_settings():
    client.get(URL)
    with SessionLocal() as db:
        db.get(BackupSettings, 1).retention_days = 730
        db.commit()
    page = client.get(URL).json()
    sent = {k: page[k] for k in ("backup_enabled", "backup_directory", "retention_days")}
    answer = client.put(URL, json={**sent, "backup_time": "04:00"})
    assert answer.status_code == 200 and answer.json()["retention_days"] == 730
    assert client.put(URL, json={"retention_days": 731}).status_code == 422


def test_backup_time_from_the_environment_counts_until_a_time_is_chosen(monkeypatch):
    client.get(URL)  # stores the settings with the built-in time
    monkeypatch.setattr(config, "BACKUP_TIME", "13:00")
    backup_schedule.sync(_job)
    assert _planned() == ["13:00"] and client.get(URL).json()["backup_time"] == "13:00"
    client.put(URL, json={"backup_time": "05:15"})
    backup_schedule.sync(_job)
    assert _planned() == ["05:15"]
    assert client.put(URL, json={"backup_time": "02:00"}).json()["backup_time"] == "02:00"  # chosen, not the default (#270)
    backup_schedule.sync(_job)
    assert _planned() == ["02:00"] and client.get(URL).json()["backup_time"] == "02:00"
    monkeypatch.setattr(config, "BACKUP_TIME", "nonsense")
    assert backup_schedule.backup_time(None) == "02:00"


def test_a_folder_name_the_system_refuses_is_explained():
    answer = client.put(URL, json={"backup_directory": "/tmp/" + "x" * 300})
    assert answer.status_code == 400 and answer.json()["detail"]


def test_backup_folder_must_be_usable(tmp_path):
    before = client.get(URL).json()["backup_directory"]
    a_file = tmp_path / "notes.txt"
    a_file.write_text("x")
    for bad in ("", "   ", str(a_file), str(a_file / "inside")):
        answer = client.put(URL, json={"backup_directory": bad})
        assert answer.status_code == 400 and answer.json()["detail"], bad
    assert client.get(URL).json()["backup_directory"] == before
    new = tmp_path / "new" / "backups"
    assert client.put(URL, json={"backup_directory": f" {new} "}).json()["backup_directory"] == str(new)
    assert not new.exists()


def test_a_folder_that_is_gone_does_not_block_the_other_settings(tmp_path):
    client.get(URL)
    gone = "/proc-not-there/usb/backups"
    with SessionLocal() as db:
        db.get(BackupSettings, 1).backup_directory = gone
        db.commit()
    answer = client.put(URL, json={"backup_directory": gone, "backup_time": "03:00"})
    assert answer.status_code == 200 and answer.json()["backup_time"] == "03:00"


def test_encryption_can_be_switched_off_while_the_feature_is_off():
    client.get(URL)
    with SessionLocal() as db:
        db.get(BackupSettings, 1).encrypt_backups = True
        db.commit()
    assert client.get(URL).json()["encryption_available"] is False
    assert client.put(f"{URL}/encryption", json={"enabled": True}).status_code == 403
    assert client.put(f"{URL}/encryption", json={"enabled": False, "passphrase": "a long passphrase"}).status_code == 403
    assert client.put(f"{URL}/encryption", json={"enabled": False}).json()["encrypt_backups"] is False


@pytest.mark.parametrize("model,read", [
    (BackupSettings, lambda db: backup_api.get_backup_settings(db)),
    (AISettings, lambda db: ai_settings_api.get_ai_settings(db)),
])
def test_two_first_requests_at_once(model, read):
    """The other request saves its row after this one saw an empty table and before it inserts."""
    build = {BackupSettings: lambda: BackupSettings(id=1), AISettings: ai_settings_api._create_default_settings}[model]
    with SessionLocal() as db:
        @event.listens_for(db, "before_flush", once=True)
        def the_other_is_faster(*_):
            with SessionLocal() as other:
                other.add(build())
                other.commit()

        assert read(db) is not None
    with SessionLocal() as db:
        assert db.query(model).count() == 1


def test_first_ai_check_uses_the_configured_address(monkeypatch):
    asked = []
    monkeypatch.setattr(config, "OLLAMA_BASE_URL", "http://ollama.example.com:11434")
    monkeypatch.setattr(ai_settings_api.OllamaService, "list_models", lambda self: asked.append(self.base_url) or [])
    assert client.get("/api/ai-settings/ollama-status").json()["connected"] is True
    assert asked == ["http://ollama.example.com:11434"]


def test_folder_list_opens_the_nearest_folder(tmp_path):
    missing = str(tmp_path / "not" / "there")
    assert client.get("/api/filesystem/list", params={"path": missing}).status_code == 404
    answer = client.get("/api/filesystem/list", params={"path": missing, "nearest": True})
    assert answer.status_code == 200 and answer.json()["current_path"] == str(tmp_path.resolve())
