"""scripts/migrate-to-github.sh: where the data goes when moving to the new repository (copy, move, keep, other folder).

Everything runs in temporary folders with HOME redirected and BUBLEX_SKIP_START=1, so no real data and no running
Bublex is touched. Also checks that BUBLEX_DATA_DIR moves the default database, vector and backup paths.
"""
import os
import shutil
import sqlite3
import subprocess
import sys

import pytest

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SCRIPT = os.path.join(ROOT, "scripts", "migrate-to-github.sh")

pytestmark = pytest.mark.skipif(
    not (shutil.which("sqlite3") and shutil.which("shasum") and shutil.which("git")),
    reason="needs sqlite3, shasum and git",
)


def _old_checkout(base, attachment_folder=None):
    """An old checkout with a small database, a vector file, attachments and a backup."""
    old = base / "old"
    data = old / "database"
    (data / "structured" / "files" / "ab").mkdir(parents=True)
    (data / "unstructured" / "milvus_data").mkdir(parents=True)
    (data / "backups").mkdir()
    (data / "README.md").write_text("tracked readme")
    (data / "unstructured" / "milvus_data" / "milvus.db").write_bytes(os.urandom(4096))
    (data / "structured" / "files" / "ab" / "abc123").write_bytes(b"attachment bytes")
    (data / "backups" / "notes_2026-12-01.db").write_bytes(b"old backup")
    db = sqlite3.connect(data / "structured" / "notes.db")
    db.executescript(
        "CREATE TABLE notes(id INTEGER PRIMARY KEY, title TEXT);"
        "CREATE TABLE accounts(id INTEGER PRIMARY KEY, name TEXT);"
        "CREATE TABLE backup_settings(id INTEGER PRIMARY KEY, attachment_storage TEXT, attachment_folder TEXT);"
        "INSERT INTO notes(title) VALUES ('a'),('b'),('c'); INSERT INTO accounts(name) VALUES ('Acme Retail');"
    )
    folder = attachment_folder(data) if callable(attachment_folder) else attachment_folder
    db.execute("INSERT INTO backup_settings VALUES (1, ?, ?)", ("folder" if folder else "database", folder))
    db.commit()
    db.close()
    return old


def _new_checkout(base):
    new = base / "new"
    (new / "database").mkdir(parents=True)
    (new / "database" / "README.md").write_text("tracked readme")
    subprocess.run(["git", "init", "-q", str(new)], check=True)
    return new


def _run(base, new, *args):
    env = dict(os.environ, HOME=str(base / "home"), BUBLEX_CHECKOUT=str(new), BUBLEX_SKIP_START="1",
               BUBLEX_BACKUP_ROOT=str(base / "backups"))
    (base / "home").mkdir(exist_ok=True)
    result = subprocess.run(["bash", SCRIPT, *args], capture_output=True, text=True, env=env, stdin=subprocess.DEVNULL, timeout=120)
    return result.returncode, result.stdout + result.stderr


def _setting(db_path):
    with sqlite3.connect(db_path) as db:
        return db.execute("SELECT attachment_folder FROM backup_settings WHERE id = 1").fetchone()[0]


def _moved_data(base):
    return list((base / "backups").glob("pre-github-move-*/moved-data"))


def test_copy_brings_every_file_and_moves_the_attachment_folder_setting(tmp_path):
    old = _old_checkout(tmp_path, attachment_folder=lambda d: str(d / "structured" / "files"))
    new = _new_checkout(tmp_path)
    rc, out = _run(tmp_path, new, "--from", str(old), "--data", "copy", "--yes")
    assert rc == 0, out
    assert "every file is identical" in out and "Counts match" in out
    for rel in ("unstructured/milvus_data/milvus.db", "structured/files/ab/abc123", "backups/notes_2026-12-01.db"):
        assert (new / "database" / rel).read_bytes() == (old / "database" / rel).read_bytes(), rel
    with sqlite3.connect(new / "database" / "structured" / "notes.db") as db:  # notes.db differs only by the folder path
        assert db.execute("SELECT count(*) FROM notes").fetchone()[0] == 3
    assert (old / "database" / "structured" / "notes.db").exists()  # the old data is untouched
    assert not (new / "database" / "data-location").exists()
    expected = str((new / "database" / "structured" / "files").resolve())
    assert _setting(new / "database" / "structured" / "notes.db") == expected
    assert _setting(old / "database" / "structured" / "notes.db") != expected  # only the copy was changed
    assert list((tmp_path / "backups").glob("pre-github-move-*/notes.db"))  # backup first


def test_move_sets_the_old_data_aside_instead_of_deleting_it(tmp_path):
    old = _old_checkout(tmp_path)
    new = _new_checkout(tmp_path)
    rc, out = _run(tmp_path, new, "--from", str(old), "--data", "move", "--yes")
    assert rc == 0, out
    assert (new / "database" / "structured" / "notes.db").exists()
    assert not (old / "database" / "structured").exists()
    assert (old / "database" / "README.md").exists()  # tracked files stay
    aside = _moved_data(tmp_path)
    assert aside and (aside[0] / "structured" / "notes.db").exists() and (aside[0] / "unstructured").exists()


def test_keep_uses_the_data_where_it_is(tmp_path):
    old = _old_checkout(tmp_path)
    new = _new_checkout(tmp_path)
    rc, out = _run(tmp_path, new, "--from", str(old), "--data", "keep", "--yes")
    assert rc == 0, out
    assert not (new / "database" / "structured").exists()
    assert (new / "database" / "data-location").read_text().strip() == str((old / "database").resolve())
    assert "Start Bublex only from this checkout" in out


def test_move_to_another_folder_points_the_checkout_there(tmp_path):
    old = _old_checkout(tmp_path, attachment_folder=lambda d: str(d / "structured" / "files"))
    new = _new_checkout(tmp_path)
    target = tmp_path / "Bublex-data"
    rc, out = _run(tmp_path, new, "--from", str(old), "--data", f"move-to:{target}", "--yes")
    assert rc == 0, out
    assert (target / "structured" / "notes.db").exists() and (target / "unstructured" / "milvus_data" / "milvus.db").exists()
    assert (new / "database" / "data-location").read_text().strip() == str(target.resolve())
    assert _setting(target / "structured" / "notes.db") == str((target / "structured" / "files").resolve())
    assert _moved_data(tmp_path)


def test_an_attachment_folder_outside_the_data_stays_where_it_is(tmp_path):
    outside = tmp_path / "MyAttachments"
    outside.mkdir()
    old = _old_checkout(tmp_path, attachment_folder=str(outside))
    new = _new_checkout(tmp_path)
    rc, out = _run(tmp_path, new, "--from", str(old), "--data", "copy", "--yes")
    assert rc == 0, out
    assert _setting(new / "database" / "structured" / "notes.db") == str(outside)
    assert "stays at" in out


def test_nothing_is_overwritten_when_the_new_checkout_has_a_database(tmp_path):
    old = _old_checkout(tmp_path)
    new = _new_checkout(tmp_path)
    (new / "database" / "structured").mkdir()
    (new / "database" / "structured" / "notes.db").write_bytes(b"test db")
    rc, out = _run(tmp_path, new, "--from", str(old), "--data", "copy", "--yes")
    assert rc != 0 and "already has its own database" in out
    assert (new / "database" / "structured" / "notes.db").read_bytes() == b"test db"


def test_without_a_terminal_and_without_data_the_default_is_copy(tmp_path):
    old = _old_checkout(tmp_path)
    new = _new_checkout(tmp_path)
    rc, out = _run(tmp_path, new, "--from", str(old), "--yes")
    assert rc == 0, out
    assert "Choice        : copy" in out and (new / "database" / "structured" / "notes.db").exists()


def test_bad_choices_are_refused_before_anything_happens(tmp_path):
    new = _new_checkout(tmp_path)
    rc, out = _run(tmp_path, new, "--data", "elsewhere")
    assert rc != 0 and "Unknown --data" in out
    rc, out = _run(tmp_path, new, "--data", "keep")
    assert rc != 0 and "needs --from" in out
    rc, out = _run(tmp_path, new, "--from", str(tmp_path / "missing"), "--yes")
    assert rc != 0 and "Folder not found" in out


def test_data_dir_moves_the_default_paths(tmp_path):
    env = {k: v for k, v in os.environ.items() if k not in ("DATABASE_URL", "MILVUS_DATA_PATH", "BACKUP_DIR")}
    env["BUBLEX_DATA_DIR"] = str(tmp_path / "data")
    code = "import app.config as c, app.db_backup as b; print(c.DATABASE_URL); print(c.MILVUS_DATA_PATH); print(c.BACKUP_DIR); print(b.default_sqlite_path())"
    out = subprocess.run([sys.executable, "-c", code], cwd=os.path.join(ROOT, "backend"), env=env, capture_output=True, text=True, timeout=60)
    lines = out.stdout.split()
    data = str(tmp_path / "data")
    assert lines == [f"sqlite:///{data}/structured/notes.db", f"{data}/unstructured/milvus_data", f"{data}/backups", f"{data}/structured/notes.db"], out.stderr
