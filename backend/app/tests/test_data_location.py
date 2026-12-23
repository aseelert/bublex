"""First-start setup: choosing the data folder and the backups. Each scenario runs in its own process, because it moves
the process to another database file."""
import json
import os
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[2]
WRAPPER = BACKEND.parent / "packaging" / "homebrew" / "bublex-wrapper.sh"
UNSET = ("DATABASE_URL", "MILVUS_DATA_PATH", "BACKUP_DIR", "BUBLEX_DATA_DIR", "SYNAPTIK_DATA_DIR", "BUBLEX_INSTALL")

PRELUDE = """
import json, os, sqlite3, sys
from pathlib import Path
from fastapi.testclient import TestClient
from app import config
from app.services import restore_service, vector_store
restore_service.requeue_search_index = lambda: 0
vector_store.start = lambda: None
from app.database import SessionLocal, init_db
from app.main import app
init_db()
client = TestClient(app)
TMP = Path(os.environ["SCENARIO_TMP"])
DEFAULT = TMP / "default"
def account(name="Acme Retail"):
    r = client.post("/api/accounts", json={"name": name}); assert r.status_code in (200, 201), r.text
def setup(**body):
    return client.post("/api/setup", json={"confirm": True, **body})
"""


def env_for(tmp_path, **extra):
    env = {k: v for k, v in os.environ.items() if k not in UNSET}
    env.update(HOME=str(tmp_path / "home"), SCENARIO_TMP=str(tmp_path), BUBLEX_LOGIN="off", BUBLEX_ALLOWED_HOSTS="testserver",
               BUBLEX_DEFAULT_DATA_DIR=str(tmp_path / "default"), BUBLEX_DATA_LOCATION_FILE=str(tmp_path / "default" / "data-location"),
               BUBLEX_LOG_DIR=str(tmp_path / "logs"), BUBLEX_STATE_DIR=str(tmp_path / "state"), **extra)
    (tmp_path / "home").mkdir(exist_ok=True)
    return env


def run(tmp_path, code, **extra):
    done = subprocess.run([sys.executable, "-c", PRELUDE + code], cwd=BACKEND, env=env_for(tmp_path, **extra),
                          capture_output=True, text=True, timeout=180)
    assert done.returncode == 0, done.stdout[-3000:] + done.stderr[-5000:]
    return done.stdout


def test_first_start_moves_the_empty_database_and_remembers_it(tmp_path):
    run(tmp_path, """
s = client.get("/api/setup").json()
assert s["needed"] and s["data"]["folder"] == str(DEFAULT) and s["data"]["fixed_by"] is None
assert s["backups"]["enabled"] and s["backups"]["folder"] == str(DEFAULT / "backups")
new, backups = TMP / "drive" / "Notes", TMP / "vault"
r = setup(data_folder=str(new), backup_enabled=True, backup_folder=str(backups)); assert r.status_code == 200, r.text
assert not r.json()["needed"] and r.json()["data"]["folder"] == str(new)
account()
assert sqlite3.connect(new / "structured" / "notes.db").execute("select count(*) from accounts where name='Acme Retail'").fetchone()[0] == 1
assert sqlite3.connect(DEFAULT / "structured" / "notes.db").execute("select count(*) from accounts where name='Acme Retail'").fetchone()[0] == 0
b = client.get("/api/backup-settings").json(); assert b["backup_directory"] == str(backups) and b["backup_enabled"]
done = client.post("/api/backup-settings/run").json(); assert done["success"] and done["sqlite_backup"].startswith(str(backups)), done
info = client.get("/api/admin/storage").json()
assert info["database"]["path"] == str(new / "structured" / "notes.db") and info["data_folder"]["source"] == "data_location_file"
# nothing in the process still points at the old folder
import types
stale = [f"{n}.{k}" for n, m in list(sys.modules.items()) if n.startswith(("app.", "scripts.")) and isinstance(m, types.ModuleType)
         for k, v in vars(m).items() if isinstance(v, (str, Path)) and str(DEFAULT) in str(v)
         and (n, k) not in (("app.config", "DEFAULT_DATA_DIR"), ("app.config", "DATA_LOCATION_FILE"))]
assert not stale, stale
""")
    run(tmp_path, """
assert config.DATA_DIR == TMP / "drive" / "Notes" and config.DATA_DIR_SOURCE == "data_location_file"
assert [a["name"] for a in client.get("/api/accounts").json()].count("Acme Retail") == 1
assert not client.get("/api/setup").json()["needed"]
""")


def test_keeping_the_default_folder_and_no_backups(tmp_path):
    run(tmp_path, """
r = setup(backup_enabled=False); assert r.status_code == 200, r.text
assert client.get("/api/backup-settings").json()["backup_enabled"] is False
assert not client.get("/api/setup").json()["needed"] and not (DEFAULT / "data-location").exists()
""")


def test_an_installation_with_data_is_never_asked_or_moved(tmp_path):
    run(tmp_path, """
account(); account("Bluefield Energy")
assert not client.get("/api/setup").json()["needed"]
assert setup(data_folder=str(TMP / "x")).status_code == 409
assert not (TMP / "x").exists() and config.DATA_DIR == DEFAULT
""")


def test_a_folder_with_a_database_is_only_used_after_a_yes_and_never_overwritten(tmp_path):
    run(tmp_path, 'account(); account("Bluefield Energy"); client.put("/api/backup-settings", json={"backup_time": "05:00"})')
    os.rename(tmp_path / "default", tmp_path / "old")
    run(tmp_path, """
found = client.post("/api/setup/check", json={"data_folder": str(TMP / "old")}).json()["data"]
assert found["existing"]["accounts"] >= 2 and not found["error"], found
assert setup(data_folder=str(TMP / "old")).status_code == 409
r = setup(data_folder=str(TMP / "old"), use_existing=True, backup_enabled=False); assert r.status_code == 200, r.text
assert "Bluefield Energy" in [a["name"] for a in client.get("/api/accounts").json()]
b = client.get("/api/backup-settings").json(); assert b["backup_enabled"] and b["backup_time"] == "05:00"  # its own settings stay
""")


def test_folder_rules(tmp_path):
    run(tmp_path, """
check = lambda p: client.post("/api/setup/check", json={"data_folder": str(p)}).json()["data"]
busy = TMP / "Documents"; busy.mkdir(); (busy / "letter.txt").write_text("x")
assert check(busy)["folder"] == str(busy / "Bublex")   # not spread between other files
assert check(TMP / "new")["folder"] == str(TMP / "new") and not (TMP / "new").exists()
assert "full path" in check("notes")["error"] and "Choose" in check("  ")["error"]
assert "program" in check(config.BASE_DIR / "backend" / "data")["error"]
assert "Dropbox" in check(TMP / "Dropbox" / "Notes")["warning"] and check(TMP / "new")["warning"] is None
bad = TMP / "bad" / "structured"; bad.mkdir(parents=True); (bad / "notes.db").write_text("not a database")
assert "not a Bublex database" in check(TMP / "bad")["error"]
locked = TMP / "locked"; locked.mkdir(); os.chmod(locked, 0o500)
assert "may not write" in check(locked / "x")["error"]
assert setup(data_folder=str(locked / "x")).status_code == 400
assert setup(backup_enabled=True, backup_folder=str(locked / "b")).status_code == 400
os.chmod(locked, 0o700)
assert config.DATA_DIR == DEFAULT and client.get("/api/setup").json()["needed"]
""")


def test_a_failed_switch_keeps_the_previous_database(tmp_path):
    run(tmp_path, """
from app import database
real, calls = database.init_db, []
def boom(): calls.append(1); raise RuntimeError("disk full")
database.init_db = boom
r = setup(data_folder=str(TMP / "new")); assert r.status_code == 400 and "nothing was changed" in r.json()["detail"], r.text
database.init_db = real
assert calls and config.DATA_DIR == DEFAULT and not (DEFAULT / "data-location").exists()
assert not (TMP / "new" / "structured" / "notes.db").exists()
account(); assert client.get("/api/setup").status_code == 200
""")


def test_missing_folder_blocks_everything_until_it_is_back(tmp_path):
    run(tmp_path, 'assert setup(data_folder=str(TMP / "drive")).status_code == 200; account()')
    os.rename(tmp_path / "drive", tmp_path / "unplugged")
    run(tmp_path, """
s = client.get("/api/setup").json(); assert s["needed"] and s["missing_folder"] == str(TMP / "drive")
r = client.get("/api/accounts"); assert r.status_code == 503 and r.json()["error"] == "data_folder_missing"
assert client.post("/mcp", json={}).status_code in (401, 503) and client.get("/health").status_code == 200
assert client.post("/api/setup/retry").json() == {"found": False}
os.rename(TMP / "unplugged", TMP / "drive")
assert client.post("/api/setup/retry").json() == {"found": True}
assert "Acme Retail" in [a["name"] for a in client.get("/api/accounts").json()]
""")
    os.rename(tmp_path / "drive", tmp_path / "renamed")
    run(tmp_path, """
r = setup(data_folder=str(TMP / "renamed"), use_existing=True); assert r.status_code == 200, r.text
assert "Acme Retail" in [a["name"] for a in client.get("/api/accounts").json()]
""")
    os.rename(tmp_path / "renamed", tmp_path / "gone")
    run(tmp_path, """
r = setup(); assert r.status_code == 200 and r.json()["missing_folder"] is None, r.text   # start again in the default folder
assert not (DEFAULT / "data-location").exists() and client.get("/api/accounts").status_code == 200
""")


@pytest.mark.parametrize("extra", [{"BUBLEX_DATA_DIR": "fixed"}, {"DATABASE_URL": "fixed"}])
def test_a_folder_from_the_environment_is_shown_but_fixed(tmp_path, extra):
    values = {"BUBLEX_DATA_DIR": str(tmp_path / "fixed"), "DATABASE_URL": f"sqlite:///{tmp_path / 'fixed.db'}"}
    run(tmp_path, """
assert client.get("/api/setup").json()["data"]["fixed_by"] == "environment"
assert setup(data_folder=str(TMP / "other")).status_code == 400 and not (TMP / "other").exists()
r = setup(backup_enabled=True, backup_folder=str(TMP / "vault")); assert r.status_code == 200, r.text
assert client.get("/api/backup-settings").json()["backup_directory"] == str(TMP / "vault")
""", **{k: values[k] for k in extra})


def test_container_keeps_its_volume_and_backup_mount(tmp_path):
    run(tmp_path, """
s = client.get("/api/setup").json(); assert s["data"]["fixed_by"] == "container"
assert setup(backup_enabled=True, backup_folder=str(TMP / "elsewhere")).status_code == 400
assert setup(backup_enabled=False).status_code == 200
""", BUBLEX_INSTALL="docker", BUBLEX_DATA_DIR=str(tmp_path / "data"), BACKUP_DIR=str(tmp_path / "backups"))


# ---- Homebrew command

def wrapper(tmp_path, *args, **extra):
    env = {"PATH": "/usr/bin:/bin:/usr/local/bin:/opt/homebrew/bin", "HOME": str(tmp_path), "BACKEND_PORT": "1", **extra}
    return subprocess.run(["bash", str(WRAPPER), *args], capture_output=True, text=True, env=env, timeout=60)


def test_homebrew_command_follows_the_chosen_folder(tmp_path):
    default = Path(wrapper(tmp_path, "data-dir").stdout.strip())
    assert not default.exists()
    chosen = tmp_path / "My Drive" / "Bublex"
    (chosen / "structured").mkdir(parents=True)
    sqlite3.connect(chosen / "structured" / "notes.db").execute("create table t(a)").connection.close()
    default.mkdir(parents=True)
    (default / "data-location").write_text(f"{chosen}\n")
    assert wrapper(tmp_path, "data-dir").stdout.strip() == str(chosen)
    assert wrapper(tmp_path, "data-dir", BUBLEX_DATA_DIR="/b").stdout.strip() == "/b"
    done = wrapper(tmp_path, "backup-before-upgrade")
    assert done.returncode == 0 and list((chosen / "backups" / "pre-update").iterdir()), done.stderr
    assert (default / "run").is_dir() and not (chosen / "run").exists()  # stop and restart look there
    os.rename(chosen, tmp_path / "gone")
    done = wrapper(tmp_path, "backup-before-upgrade")
    assert done.returncode == 1 and "was not found" in done.stderr and not chosen.exists()


def test_homebrew_command_does_not_fix_the_folder():
    exported = re.findall(r"^\s*export (\w+)", WRAPPER.read_text(), re.M)
    assert not {"BUBLEX_DATA_DIR", "DATABASE_URL", "MILVUS_DATA_PATH", "BACKUP_DIR"} & set(exported)
    assert {"BUBLEX_DEFAULT_DATA_DIR", "BUBLEX_DATA_LOCATION_FILE"} <= set(exported)


def test_documents_kept_in_icloud_gets_the_sync_warning(tmp_path, monkeypatch):
    from app.services import data_location

    monkeypatch.setenv("HOME", str(tmp_path))
    folder = tmp_path / "Documents" / "Bublex"
    assert data_location.check_data_folder(str(folder))["warning"] is None
    (tmp_path / "Library/Mobile Documents/com~apple~CloudDocs/Documents").mkdir(parents=True)
    assert "iCloud Drive" in data_location.check_data_folder(str(folder))["warning"]
    assert data_location.check_data_folder(str(tmp_path / "Bublex"))["warning"] is None
