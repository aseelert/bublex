"""scripts/move-app.sh: the whole program folder moves and nothing still names the old place."""
import os
import shutil
import sqlite3
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "move-app.sh"
pytestmark = pytest.mark.skipif(not shutil.which("sqlite3") or not shutil.which("perl"), reason="needs sqlite3 and perl")


def git(folder, *args):
    subprocess.run(["git", "-C", str(folder), "-c", "user.name=t", "-c", "user.email=t@example.com", *args], check=True, capture_output=True)


@pytest.fixture
def checkout(tmp_path):
    root = tmp_path.resolve() / "old place" / "bublex"
    (root / "scripts").mkdir(parents=True)
    shutil.copy2(SCRIPT, root / "scripts" / "move-app.sh")
    git(root, "init", "-q"); git(root, "add", "scripts"); git(root, "commit", "-qm", "x")
    git(root, "worktree", "add", "-q", str(root / ".claude" / "wt"))
    (root / "database" / "structured").mkdir(parents=True)
    make_db(root / "database", root / "database" / "backups", root.parent / "bublex-files")
    (root / "backend" / "venv" / "bin").mkdir(parents=True)
    (root / "backend" / "venv" / "bin" / "pip").write_text(f"#!{root}/backend/venv/bin/python\n")
    return root


def make_db(data, backups, attachments):
    conn = sqlite3.connect(data / "structured" / "notes.db")
    conn.executescript("create table notes(id); insert into notes values (1), (2); create table backup_settings(id, backup_directory, attachment_folder);")
    conn.execute("insert into backup_settings values (1, ?, ?)", (str(backups), str(attachments)))
    conn.commit(); conn.close()


def move(root, target, **env):
    clean = {k: v for k, v in os.environ.items() if k not in ("BUBLEX_DATA_DIR", "BUBLEX_INSTALL")}
    return subprocess.run([str(root / "scripts" / "move-app.sh"), str(target), "--yes"], cwd=root, capture_output=True, text=True,
                          env={**clean, "BUBLEX_SKIP_START": "1", **env}, timeout=60)


def folders(data):
    conn = sqlite3.connect(data / "structured" / "notes.db")
    try:
        return conn.execute("select backup_directory, attachment_folder from backup_settings").fetchone()
    finally:
        conn.close()


def test_move_corrects_every_place_that_names_the_old_folder(checkout, tmp_path):
    new = tmp_path.resolve() / "new" / "deep" / "My Bublex"
    done = move(checkout, new)
    assert done.returncode == 0 and "notes: 2" in done.stdout, done.stderr
    assert not checkout.exists()
    # a folder whose name only starts the same is not touched
    assert folders(new / "database") == (str(new / "database" / "backups"), str(checkout.parent / "bublex-files"))
    assert (new / "backend/venv/bin/pip").read_text() == f"#!{new}/backend/venv/bin/python\n"
    git(new / ".claude" / "wt", "status")
    listed = subprocess.run(["git", "-C", str(new), "worktree", "list"], capture_output=True, text=True).stdout
    assert str(new / ".claude" / "wt") in listed and "old place" not in listed


def test_data_elsewhere_stays_and_existing_folder_gets_a_folder_inside(checkout, tmp_path):
    data = tmp_path.resolve() / "data"
    (data / "structured").mkdir(parents=True)
    make_db(data, checkout / "database" / "backups", data / "files")
    (checkout / "database" / "data-location").write_text(f"{data}\n")
    apps = tmp_path.resolve() / "Apps"; apps.mkdir(); (apps / "other.txt").write_text("x")
    assert move(checkout, apps).returncode == 0
    assert (apps / "bublex" / "database" / "data-location").read_text().strip() == str(data)
    assert folders(data) == (str(apps / "bublex" / "database" / "backups"), str(data / "files"))


def test_refusals_change_nothing(checkout, tmp_path):
    assert move(checkout, checkout / "inside").returncode == 1
    (tmp_path / "Apps" / "bublex").mkdir(parents=True)
    assert move(checkout, tmp_path / "Apps").returncode == 1
    assert move(checkout, tmp_path / "x", BUBLEX_INSTALL="homebrew").returncode == 1
    assert checkout.exists() and not (tmp_path / "x").exists()


def test_another_drive_copies_and_keeps_the_old_folder(checkout, tmp_path):
    fake = tmp_path / "bin"; fake.mkdir()
    (fake / "stat").write_text('#!/bin/sh\nfor a; do last=$a; done\ncase "$last" in *"old place"*) echo 1 ;; *) echo 2 ;; esac\n'); (fake / "stat").chmod(0o755)
    new = tmp_path.resolve() / "drive" / "bublex"
    done = move(checkout, new, PATH=f"{fake}:{os.environ['PATH']}")
    assert done.returncode == 0 and "was not changed" in done.stdout, done.stderr
    assert folders(checkout / "database")[0] == str(checkout / "database" / "backups")
    assert folders(new / "database")[0] == str(new / "database" / "backups") and not (new / "backend" / "venv").exists()
