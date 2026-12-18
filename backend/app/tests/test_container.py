"""Container mode (BUBLEX_INSTALL=docker): storage check, backup folder, update texts, host names, image files."""
import gc
import os
import subprocess
import sys
import tempfile
from pathlib import Path

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_container.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import branding, config, container, version  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.middleware import request_guard  # noqa: E402
from app.models.backup_settings import BackupSettings  # noqa: E402
from app.services import auth_service as auth  # noqa: E402
from app.services import install_method, update_apply, update_check  # noqa: E402
from app.tests.test_update_check import commit, git  # noqa: E402

init_db()
client = TestClient(app, base_url="http://localhost:8000")
ROOT = Path(__file__).resolve().parents[3]


@pytest.fixture
def docker(monkeypatch, tmp_path):
    """The settings of the image, with the backup folder in a temp folder."""
    # All test modules share one SQLite file. A session an earlier module never closed keeps the write lock
    # until Python collects it; the writes of these tests then fail with "database is locked" (503).
    gc.collect()
    monkeypatch.setenv("BUBLEX_INSTALL", "docker")
    monkeypatch.delenv("BUBLEX_UPGRADE_COMMAND", raising=False)
    backups = tmp_path / "backups"
    backups.mkdir()
    monkeypatch.setattr(config, "BACKUP_DIR", str(backups))
    return tmp_path


# ------------------------------------------------------------------ storage check

def test_storage_check_passes_on_a_local_folder_and_leaves_nothing(tmp_path):
    folder = tmp_path / "structured"
    assert container.storage_problem(folder) is None
    assert list(folder.iterdir()) == []


@pytest.mark.skipif(os.geteuid() == 0, reason="root can write everywhere")
def test_storage_check_names_a_folder_that_is_not_writable(tmp_path):
    folder = tmp_path / "readonly"
    folder.mkdir()
    folder.chmod(0o500)
    try:
        problem = container.storage_problem(folder)
    finally:
        folder.chmod(0o700)
    assert problem and "not writable" in problem and "PUID" in problem


def test_storage_check_fails_when_a_second_program_gets_the_lock(tmp_path, monkeypatch):
    real = subprocess.run
    monkeypatch.setattr(container.subprocess, "run", lambda *a, **k: subprocess.CompletedProcess(a, 0, "got-lock\n", ""))
    problem = container.storage_problem(tmp_path)
    monkeypatch.setattr(container.subprocess, "run", real)
    assert problem and "file locks" in problem
    assert list(tmp_path.iterdir()) == []


def test_serve_checks_storage_then_starts_on_port_8000(monkeypatch, tmp_path):
    for name in ("BUBLEX_TLS", "BUBLEX_TLS_CERT", "BUBLEX_TLS_KEY"):
        monkeypatch.delenv(name, raising=False)
    command = container.server_command()
    assert command[-5:] == ["--host", "0.0.0.0", "--port", "8000", "--no-access-log"]


def test_check_storage_exit_codes(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(config, "DATABASE_URL", f"sqlite:///{tmp_path / 'structured' / 'notes.db'}")
    monkeypatch.setattr(config, "MILVUS_DATA_PATH", str(tmp_path / "unstructured" / "milvus_data"))
    monkeypatch.setattr(config, "BACKUP_DIR", str(tmp_path / "backups"))
    assert container.check_storage() == 0
    assert (tmp_path / "backups").is_dir()

    monkeypatch.setattr(container, "storage_problem", lambda folder: f"The folder {folder} does not honour file locks")
    assert container.check_storage() == 1
    err = capsys.readouterr().err
    assert "does not honour file locks" in err and "named volume" in err and "BUBLEX_SKIP_STORAGE_CHECK" in err

    monkeypatch.setenv("BUBLEX_SKIP_STORAGE_CHECK", "1")
    assert container.check_storage() == 0
    assert container.main(["check"]) == 0 and container.main([]) == 2


# ------------------------------------------------------------------ backup folder

def test_backup_folder_is_free_outside_a_container(monkeypatch):
    monkeypatch.delenv("BUBLEX_INSTALL", raising=False)
    assert not container.in_container()
    assert container.backup_dir_problem("/somewhere/else") is None
    assert container.pin_backup_dir() is None


def test_backup_folder_must_be_the_mounted_one_in_a_container(docker):
    backups = config.BACKUP_DIR
    assert container.in_container()
    assert container.backup_dir_problem(backups) is None
    assert container.backup_dir_problem(os.path.join(backups, "weekly")) is None
    assert container.backup_dir_problem(None) is None
    problem = container.backup_dir_problem("/Users/someone/Bublex/backups")
    assert problem and backups in problem and "mount" in problem
    assert container.backup_dir_problem(backups + "-other") is not None   # a name that only starts the same
    assert container.backup_dir_problem(os.path.join(backups, "..", "outside")) is not None


def test_backup_settings_api_refuses_another_folder_in_a_container(docker):
    before = client.get("/api/backup-settings").json()
    try:
        refused = client.put("/api/backup-settings", json={"backup_directory": "/tmp/not-mounted"})
        assert refused.status_code == 400 and config.BACKUP_DIR in refused.json()["detail"]
        assert client.get("/api/backup-settings").json()["backup_directory"] == before["backup_directory"]
        inside = os.path.join(config.BACKUP_DIR, "nightly")
        assert client.put("/api/backup-settings", json={"backup_directory": inside}).status_code == 200
        assert client.put("/api/backup-settings", json={"retention_days": before["retention_days"]}).status_code == 200
    finally:
        db = SessionLocal()
        db.query(BackupSettings).filter(BackupSettings.id == 1).update({"backup_directory": before["backup_directory"]})
        db.commit()
        db.close()


def test_a_backup_folder_from_another_computer_is_corrected_at_start(docker):
    client.get("/api/backup-settings")  # makes sure the row exists
    db = SessionLocal()
    row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
    before = row.backup_directory
    row.backup_directory = "/Users/someone/Library/Bublex/backups"
    db.commit()
    db.close()
    try:
        assert container.pin_backup_dir() == "/Users/someone/Library/Bublex/backups"
        db = SessionLocal()
        assert db.query(BackupSettings).filter(BackupSettings.id == 1).first().backup_directory == config.BACKUP_DIR
        db.close()
        assert container.pin_backup_dir() is None   # nothing left to correct
    finally:
        db = SessionLocal()
        db.query(BackupSettings).filter(BackupSettings.id == 1).update({"backup_directory": before})
        db.commit()
        db.close()


def test_a_local_ollama_address_is_replaced_in_a_container(docker, monkeypatch):
    from app.models.ai_settings import AISettings

    client.get("/api/ai-settings")  # makes sure the row exists
    db = SessionLocal()
    row = db.query(AISettings).filter(AISettings.id == 1).first()
    before = row.ollama_base_url
    db.close()

    def saved(value=None):
        session = SessionLocal()
        try:
            item = session.query(AISettings).filter(AISettings.id == 1).first()
            if value is not None:
                item.ollama_base_url = value
                session.commit()
            return item.ollama_base_url
        finally:
            session.close()

    try:
        monkeypatch.setattr(config, "OLLAMA_BASE_URL", "http://host.docker.internal:11434")
        saved("http://localhost:11434")
        assert container.pin_ollama_url() == "http://localhost:11434" and saved() == "http://host.docker.internal:11434"
        saved("http://gpu-box.lan:11434")   # set by the owner: left alone
        assert container.pin_ollama_url() is None and saved() == "http://gpu-box.lan:11434"
        saved("http://127.0.0.1:11434")
        monkeypatch.setattr(config, "OLLAMA_BASE_URL", "http://localhost:11434")   # nothing better known
        assert container.pin_ollama_url() is None and saved() == "http://127.0.0.1:11434"
        monkeypatch.delenv("BUBLEX_INSTALL")
        monkeypatch.setattr(config, "OLLAMA_BASE_URL", "http://host.docker.internal:11434")
        assert container.pin_ollama_url() is None and saved() == "http://127.0.0.1:11434"   # not in a container
    finally:
        saved(before)


# ------------------------------------------------------------------ state folder, commands

def test_state_dir_replaces_both_home_folders(monkeypatch, tmp_path):
    monkeypatch.setenv("BUBLEX_STATE_DIR", str(tmp_path / "config"))
    monkeypatch.delenv("BUBLEX_AUTH_DB", raising=False)
    assert branding.data_dir() == tmp_path / "config" and branding.config_dir() == tmp_path / "config"
    assert auth.db_path() == tmp_path / "config" / "auth.db"
    monkeypatch.delenv("BUBLEX_STATE_DIR")
    assert branding.data_dir().name in (".bublex", ".synaptik")


@pytest.mark.skipif(os.geteuid() == 0, reason="only root can switch user")
def test_commands_keep_the_user_when_not_root(tmp_path):
    assert container.drop_to_owner(tmp_path / "missing" / "auth.db") is False


# ------------------------------------------------------------------ updates

def test_install_method_and_upgrade_command(docker, monkeypatch):
    assert install_method.detect() == {"method": "docker", "upgrade_command": "docker compose pull && docker compose up -d"}
    monkeypatch.setenv("BUBLEX_UPGRADE_COMMAND", "git pull && docker compose up -d --build")
    assert install_method.detect()["upgrade_command"] == "git pull && docker compose up -d --build"
    assert update_check.update_commands() == ["git pull && docker compose up -d --build"]
    steps = update_check.update_steps()
    assert any("compose file" in s for s in steps) and any("git pull && docker compose up -d --build" in s for s in steps)
    assert not any("bublex.sh" in s for s in steps)


def test_update_check_compares_releases_in_a_container(docker, monkeypatch, tmp_path):
    origin = tmp_path / "releases.git"
    git(str(tmp_path), "init", "-q", "--bare", "-b", "main", str(origin))
    work = tmp_path / "work"
    git(str(tmp_path), "clone", "-q", str(origin), str(work))
    commit(str(work), "release")
    git(str(work), "push", "-q", "origin", "HEAD:main")
    for tag in ("v2.0.1", "v2.1.0"):
        git(str(work), "tag", tag)
    git(str(work), "push", "-q", "origin", "--tags")
    monkeypatch.setenv("BUBLEX_UPDATE_RELEASES_URL", str(origin))
    monkeypatch.setenv("BUBLEX_UPDATE_CHECK_NETWORK", "on")
    monkeypatch.setattr(version, "BACKEND_VERSION", "2.0.1")
    monkeypatch.setattr(version, "_REPO_ROOT", str(tmp_path / "image-without-git"))
    monkeypatch.setattr(version, "git_info", lambda: {"commit": None, "branch": None})
    status = update_check.compute_status()
    assert status["install_method"] == "docker" and status["status"] == "behind" and status["latest_version"] == "2.1.0"
    assert "docker compose pull && docker compose up -d" in status["message"] and "bublex upgrade" not in status["message"]


def test_update_now_is_blocked_in_a_container(docker):
    plan = update_apply.build_plan()
    assert plan["install_method"] == "docker" and plan["can_apply"] is False
    assert plan["upgrade_command"] == "docker compose pull && docker compose up -d"
    assert any("container" in b and "docker compose" in b for b in plan["blockers"])


# ------------------------------------------------------------------ host names

def test_any_host_name_needs_the_forced_login(monkeypatch):
    monkeypatch.setenv("BUBLEX_ALLOWED_HOSTS", "*")
    monkeypatch.setenv("BUBLEX_LOGIN", "required")
    assert request_guard.any_host() and "*" not in request_guard.extra_hosts()
    assert request_guard.host_allowed("nas.lan:8000") and request_guard.host_allowed("192.168.1.20")
    assert not request_guard.host_allowed("") and not request_guard.host_allowed(None)
    # only the page's own origin is ours, never another site
    assert request_guard.origin_allowed("http://nas.lan:8000", "nas.lan:8000")
    assert request_guard.origin_allowed("https://notes.example", "notes.example")
    assert not request_guard.origin_allowed("http://evil.example", "nas.lan:8000")
    assert not request_guard.origin_allowed("http://nas.lan:9000", "nas.lan:8000")
    assert not request_guard.origin_allowed("http://nas.lan:8000", None)

    for mode in ("off", "auto"):
        monkeypatch.setenv("BUBLEX_LOGIN", mode)
        assert not request_guard.any_host()
        assert not request_guard.host_allowed("nas.lan:8000") and request_guard.host_allowed("localhost:8000")
        assert not request_guard.origin_allowed("http://nas.lan:8000", "nas.lan:8000")


def test_a_container_answers_under_any_name_but_only_after_login(monkeypatch, tmp_path):
    monkeypatch.setenv("BUBLEX_ALLOWED_HOSTS", "*")
    monkeypatch.setenv("BUBLEX_LOGIN", "required")
    monkeypatch.setenv("BUBLEX_AUTH_DB", str(tmp_path / "login" / "auth.db"))
    auth.forget_cache()
    auth.limiter.clear()
    try:
        nas = TestClient(app, base_url="http://nas.lan:8000", follow_redirects=False)
        nas.no_mcp_token = True
        assert nas.get("/health").status_code == 200
        assert nas.get("/api/auth/status").json()["setup_needed"] is True
        assert nas.get("/api/accounts").status_code == 401
        assert nas.post("/api/accounts", json={"name": "Acme Retail"}, headers={"Origin": "http://evil.example"}).status_code == 403
        assert nas.post("/mcp", json={}).status_code == 401
    finally:
        auth.forget_cache()
        auth.limiter.clear()


# ------------------------------------------------------------------ the image files

def test_image_sets_the_container_settings():
    text = (ROOT / "Dockerfile").read_text()
    for setting in ("BUBLEX_INSTALL=docker", "BUBLEX_LOGIN=required", 'BUBLEX_ALLOWED_HOSTS="*"', "BUBLEX_SERVE_FRONTEND=1",
                    "BUBLEX_DATA_DIR=/data", "BUBLEX_STATE_DIR=/data/config", "BACKUP_DIR=/backups", "BUBLEX_SECRET_STORE=file"):
        assert setting in text, setting
    assert 'VOLUME ["/data", "/backups"]' in text and "HEALTHCHECK" in text and "app.container" in text
    assert "python:3.11-slim-bookworm" in text   # Debian (glibc): Milvus Lite has no wheels for Alpine
    assert "Development\\/Testing Dependencies" in text   # the test tools are not installed
    assert "USER " not in text   # the entrypoint switches to PUID:PGID itself


def test_entrypoint_drops_root_and_checks_storage():
    path = ROOT / "docker" / "entrypoint.sh"
    text = path.read_text()
    assert os.access(path, os.X_OK)
    assert subprocess.run(["sh", "-n", str(path)], capture_output=True).returncode == 0
    assert "setpriv --reuid" in text and "--clear-groups" in text
    assert "exec python -m app.container serve" in text   # storage check, HTTPS, then the server (test_tls.py)


def test_compose_keeps_data_outside_and_listens_locally_by_default():
    text = (ROOT / "compose.yaml").read_text()
    assert "${BUBLEX_BIND:-127.0.0.1}:${BUBLEX_PORT:-8000}:8000" in text
    assert "${BUBLEX_DATA:-bublex-data}:/data" in text and "${BUBLEX_BACKUPS:-bublex-backups}:/backups" in text
    assert "no-new-privileges:true" in text and "restart: unless-stopped" in text
    ignore = (ROOT / ".dockerignore").read_text().split()
    assert ignore[0].startswith("#") or "*" in ignore
    assert "*" in ignore and "!backend/" in ignore and "backend/venv" in ignore and "frontend/node_modules" in ignore
    assert "!database/" not in ignore   # the data folder of a checkout never goes into an image


def test_compose_repeats_the_health_check_of_the_image():
    """Podman ignores HEALTHCHECK in images it builds in OCI format (podman-compose, podman build), so compose.yaml
    carries the same check; the two must not drift apart (#103)."""
    compose = (ROOT / "compose.yaml").read_text()
    dockerfile = (ROOT / "Dockerfile").read_text()
    assert 'CMD ["python", "-m", "app.container", "health"]' in dockerfile
    assert 'test: ["CMD", "python", "-m", "app.container", "health"]' in compose
    for setting in ("interval", "timeout", "start-period", "retries"):
        value = dockerfile.split(f"--{setting}=", 1)[1].split()[0]
        assert f"{setting.replace('-', '_')}: {value}" in compose, setting
