"""Moving a filled installation to another folder. Each scenario runs in its own process (see test_data_location.py)."""
import os
import subprocess

from app.tests.test_data_location import BACKEND, run

HELP = """
import time
from app.services import data_move
OLD, NEW = DEFAULT, TMP / "drive" / "Bublex"
def fill():
    account(); account("Bluefield Energy")
    acc = [a for a in client.get("/api/accounts").json() if a["name"] == "Acme Retail"][0]["id"]
    r = client.post(f"/api/accounts/{acc}/notes", json={"account_id": acc, "title": "Kickoff", "content": "hello"}); assert r.status_code in (200, 201), r.text
    client.put("/api/backup-settings", json={"backup_directory": str(OLD / "backups")})
    for rel in ("backups/notes_2026-01-02.db", "structured/files/ab/abc", "unstructured/milvus_data/milvus_lite.db", "personal_sources.json",
                "logs/app.log", "run/backend.pid"):
        (OLD / rel).parent.mkdir(parents=True, exist_ok=True); (OLD / rel).write_text(rel)
def move(what, folder, **body):
    r = client.post("/api/setup/move", json={"what": what, "folder": str(folder), "confirm": True, **body})
    if r.status_code != 200: return r
    end = time.time() + 60
    while client.get("/api/setup/move").json()["state"] == "running" and time.time() < end: time.sleep(0.05)
    return client.get("/api/setup/move").json()
def names(): return sorted(a["name"] for a in client.get("/api/accounts").json())
def backup_dir(): return client.get("/api/backup-settings").json()["backup_directory"]
def rows(folder, table="accounts"): return sqlite3.connect(folder / "structured" / "notes.db").execute(f"select count(*) from {table}").fetchone()[0]
"""


def test_everything_moves_and_the_old_folder_stays(tmp_path):
    run(tmp_path, HELP + """
fill()
p = client.post("/api/setup/move/check", json={"what": "everything", "folder": str(NEW)}).json()
assert not p["error"] and p["files"] == 5 and p["backup_folder"] == str(NEW / "backups") and not NEW.exists(), p
s = move("everything", NEW); assert s["state"] == "done", s
assert s["old_copy"] == ["backups", "personal_sources.json", "structured", "unstructured"], s  # what may be deleted: not data-location
assert config.DATA_DIR == NEW and backup_dir() == str(NEW / "backups") and "Bluefield Energy" in names()
for rel in ("backups/notes_2026-01-02.db", "structured/files/ab/abc", "unstructured/milvus_data/milvus_lite.db", "personal_sources.json"):
    assert (NEW / rel).read_text() == rel and (OLD / rel).read_text() == rel, rel
assert not (NEW / "logs").exists() and not (NEW / "run").exists() and not (NEW / ".bublex-move").exists()
before = rows(OLD); account("Harbor Insurance"); assert rows(OLD) == before and rows(NEW) == before + 1
""")
    run(tmp_path, HELP + """
assert config.DATA_DIR == NEW and "Harbor Insurance" in names() and not client.get("/api/setup").json()["needed"]
# and back again: the copy that is still there is set aside, never overwritten or used
assert move("everything", OLD).status_code == 409
s = move("everything", OLD, set_aside_existing=True); assert s["state"] == "done", s
assert config.DATA_DIR == OLD and not (OLD / "data-location").exists() and "Harbor Insurance" in names() and backup_dir() == str(OLD / "backups")
aside = [d for d in OLD.iterdir() if d.name.startswith("previous-data-")]; assert len(aside) == 1 and rows(aside[0]) == rows(OLD) - 1
assert (OLD / "logs" / "app.log").exists()
""")


def test_only_the_data_and_only_the_backups(tmp_path):
    run(tmp_path, HELP + """
fill()
s = move("data", NEW); assert s["state"] == "done" and "backups" not in s["old_copy"], s
assert config.DATA_DIR == NEW and backup_dir() == str(OLD / "backups") and not (NEW / "backups").exists()
(OLD / "backups" / "letter.txt").write_text("not ours")
s = move("backups", TMP / "vault"); assert s["state"] == "done", s
assert backup_dir() == str(TMP / "vault") and [f.name for f in (TMP / "vault").iterdir()] == ["notes_2026-01-02.db"]
assert config.DATA_DIR == NEW and (OLD / "backups" / "notes_2026-01-02.db").exists()
(TMP / "other").mkdir(); (TMP / "other" / "notes_2026-01-02.db").write_text("someone else's")
s = move("backups", TMP / "other"); assert s["state"] == "failed" and "same name" in s["error"] and backup_dir() == str(TMP / "vault"), s
s = move("everything", TMP / "all"); assert s["state"] == "done", s   # backups from outside come along
assert backup_dir() == str(TMP / "all" / "backups") and (TMP / "all" / "backups" / "notes_2026-01-02.db").exists()
""")


def test_attachment_folder_follows_when_it_is_inside_and_stays_when_not(tmp_path):
    run(tmp_path, HELP + """
fill()
def attachments(folder):
    with SessionLocal() as db:
        from sqlalchemy import text
        db.execute(text("update backup_settings set attachment_storage='folder', attachment_folder=:f"), {"f": str(folder)}); db.commit()
now = lambda: client.get("/api/attachment-storage").json()["folder"]
(OLD / "pictures").mkdir(); (OLD / "pictures" / "x").write_text("x"); attachments(OLD / "pictures")
assert move("data", NEW)["state"] == "done" and now() == str(NEW / "pictures") and (NEW / "pictures" / "x").exists()
(TMP / "outside").mkdir(); attachments(TMP / "outside")
p = client.post("/api/setup/move/check", json={"what": "data", "folder": str(TMP / "b")}).json()
assert {"name": "Attachments", "folder": str(TMP / "outside")} in p["stays"], p
assert move("data", TMP / "b")["state"] == "done" and now() == str(TMP / "outside")
""")


def test_a_failed_move_changes_nothing(tmp_path):
    run(tmp_path, HELP + """
fill()
from app import database
real = database.init_db
def boom(): raise RuntimeError("disk full")
database.init_db = boom
s = move("everything", NEW); assert s["state"] == "failed" and "nothing was changed" in s["error"], s
database.init_db = real
assert config.DATA_DIR == OLD and not (OLD / "data-location").exists() and backup_dir() == str(OLD / "backups")
assert not (NEW / "structured").exists() and not (NEW / ".bublex-move").exists()
account("Harbor Insurance"); assert "Harbor Insurance" in names()
assert move("everything", NEW)["state"] == "done"
""")


def test_nobody_writes_into_the_old_database_during_a_move(tmp_path):
    """A job that runs across the switch is refused; a request in the pause gets 503; a late connection cannot write."""
    run(tmp_path, HELP + """
import threading
from sqlalchemy import text
fill()
seen = {}
real = data_move.verify_sqlite
def slow(*a, **k):
    seen["request"] = client.get("/api/accounts").status_code
    seen["progress"] = client.get("/api/setup/move").json()["step"]
    late = sqlite3.connect(OLD / "structured" / "notes.db", timeout=0.1)
    try: late.execute("update notes set title = 'late'"); seen["late"] = "written"
    except sqlite3.OperationalError as exc: seen["late"] = str(exc)
    late.close()
    return real(*a, **k)
data_move.verify_sqlite = slow
s = move("data", NEW); assert s["state"] == "done", s
assert seen == {"request": 503, "progress": "check", "late": "database is locked"}, seen
data_move.verify_sqlite, data_move.QUIET_SECONDS = real, 0.3
busy = SessionLocal(); busy.execute(text("select 1"))
s = move("data", TMP / "b"); assert s["state"] == "failed" and "busy" in s["error"] and config.DATA_DIR == NEW, s
busy.close(); assert move("data", TMP / "b")["state"] == "done"
""")


def test_a_kill_before_the_switch_leaves_the_old_folder_in_use(tmp_path):
    env = {}
    from app.tests.test_data_location import PRELUDE, env_for
    import sys

    env = env_for(tmp_path)
    code = PRELUDE + HELP + """
fill()
from app.services import data_location
data_location._write_location = lambda folder: os._exit(9)
move("everything", NEW)
"""
    assert subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=env, capture_output=True, timeout=180).returncode == 9
    run(tmp_path, HELP + """
assert config.DATA_DIR == OLD and "Bluefield Energy" in names() and backup_dir() == str(OLD / "backups")
assert move("everything", NEW).status_code == 409   # the finished copy is there
assert move("everything", NEW, set_aside_existing=True)["state"] == "done"
""")


def test_index_that_changed_is_built_again(tmp_path):
    run(tmp_path, HELP + """
fill(); calls = []
restore_service.requeue_search_index = lambda: calls.append(1)
real = data_move._copy
def touched(source, target):
    done = real(source, target)
    if "milvus" in str(source): source.write_text("written meanwhile")
    return done
data_move._copy = touched
s = move("data", NEW); assert s["state"] == "done" and s["index_rebuilt"] and calls, s
assert not (NEW / "unstructured").exists()
""")


def test_what_is_refused(tmp_path):
    run(tmp_path, HELP + """
fill()
error = lambda what, folder: client.post("/api/setup/move/check", json={"what": what, "folder": str(folder)}).json()["error"]
assert "in use now" in error("data", OLD) and "inside the other" in error("data", OLD / "sub" / "Bublex")
assert "in use now" in error("backups", OLD / "backups") and "full path" in error("data", "notes")
data_move.SPARE_BYTES = 1 << 60
assert "free space" in error("everything", NEW)
assert client.post("/api/setup/move", json={"what": "data", "folder": str(NEW)}).status_code == 400
assert not NEW.exists()
""")
    fixed = tmp_path / "fixed"
    run(tmp_path, HELP + """
r = client.post("/api/setup/move/check", json={"what": "data", "folder": str(NEW)}).json(); assert "outside the app" in r["error"], r
assert move("backups", TMP / "vault")["state"] == "done"
""", BUBLEX_DATA_DIR=str(fixed))


def test_linked_folder_stays_linked(tmp_path):
    run(tmp_path, HELP + """
fill()
(TMP / "nas").mkdir(); (TMP / "nas" / "notes_2026-02-03.db").write_text("b")
(OLD / "far").symlink_to(TMP / "nas")
assert move("data", NEW)["state"] == "done"
assert (NEW / "far").is_symlink() and os.path.realpath(NEW / "far") == os.path.realpath(TMP / "nas")
""")
