"""The upgrade check for releases (scripts/release/check_upgrade.py, issue #95).

One real run upgrades the snapshot of the last release with the current code, so every pull request that adds a
migration is upgraded from the last release in the normal test suite too. The other tests show that the check
fails for a missing migration, a migration that is not idempotent and one that loses rows.
"""
import importlib.util
import re
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
SCRIPT = ROOT / "scripts" / "release" / "check_upgrade.py"
spec = importlib.util.spec_from_file_location("check_upgrade", SCRIPT)
check_upgrade = importlib.util.module_from_spec(spec)
sys.modules["check_upgrade"] = check_upgrade      # dataclasses look the module up while the file loads
spec.loader.exec_module(check_upgrade)


def _db(path: Path, sql: str) -> Path:
    conn = sqlite3.connect(path)
    conn.executescript(sql)
    conn.commit()
    conn.close()
    return path


BASE = """
CREATE TABLE accounts (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL, color VARCHAR);
CREATE INDEX ix_accounts_name ON accounts (name);
CREATE TABLE schema_migrations (id VARCHAR PRIMARY KEY, status VARCHAR);
INSERT INTO accounts (name) VALUES ('Acme Retail'), ('Bluefield Energy');
"""


def test_there_is_a_snapshot_for_every_release():
    tags = subprocess.run(["git", "tag", "--list", "v*"], cwd=ROOT, capture_output=True, text=True).stdout.split()
    if not tags:
        pytest.skip("no release tags in this checkout (shallow clone)")
    have = {p.stem for p in check_upgrade.snapshots()}
    assert {t for t in tags if t.count(".") == 2} <= have, "build the missing ones: python3 scripts/release/build_upgrade_snapshot.py <tag>"


def test_snapshots_hold_example_data_only():
    for path in check_upgrade.SNAPSHOT_DIR.glob("*.sql"):
        text = path.read_text(encoding="utf-8")
        assert "Acme Retail" in text and "Alex Morgan" in text, path.name
        emails = set(re.findall(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+", text))
        assert emails and all(e.endswith("@example.com") for e in emails), (path.name, emails)


def test_missing_migration_shows_as_a_schema_difference(tmp_path):
    upgraded = _db(tmp_path / "up.db", BASE)
    fresh = _db(tmp_path / "fresh.db", BASE.replace("color VARCHAR)", "color VARCHAR, is_personal BOOLEAN NOT NULL DEFAULT 0)")
                .replace("CREATE INDEX ix_accounts_name ON accounts (name);", "CREATE INDEX ix_accounts_name ON accounts (name);\nCREATE TABLE goals (id INTEGER PRIMARY KEY);"))
    problems = check_upgrade.schema_differences(check_upgrade.schema_of(upgraded), check_upgrade.schema_of(fresh))
    assert "column accounts.is_personal is missing after the upgrade (a model change without a migration?)" in problems
    assert "table goals is missing after the upgrade (a model without a migration?)" in problems
    assert check_upgrade.schema_differences(check_upgrade.schema_of(fresh), check_upgrade.schema_of(fresh)) == []


def test_index_and_column_details_are_compared(tmp_path):
    upgraded = _db(tmp_path / "up.db", BASE.replace("CREATE INDEX ix_accounts_name ON accounts (name);", "").replace("color VARCHAR", "color VARCHAR(7)"))
    fresh = _db(tmp_path / "fresh.db", BASE.replace("color VARCHAR", "color VARCHAR NOT NULL DEFAULT ''"))
    problems = check_upgrade.schema_differences(check_upgrade.schema_of(upgraded), check_upgrade.schema_of(fresh))
    assert problems == ["index ix_accounts_name on accounts is missing after the upgrade"]
    details = check_upgrade.column_differences(check_upgrade.schema_of(upgraded), check_upgrade.schema_of(fresh))
    assert details == ["column accounts.color: NOT NULL differs (upgraded False, fresh True)"]   # VARCHAR(7) and VARCHAR are the same type


def test_lost_rows_and_dropped_tables_fail():
    assert check_upgrade.lost_rows({"accounts": 2, "notes": 4}, {"accounts": 2, "notes": 5}) == []
    assert check_upgrade.lost_rows({"accounts": 2}, {"accounts": 1}) == ["table accounts lost rows: 2 before, 1 after"]
    assert check_upgrade.lost_rows({"clusters": 1}, {}) == ["table clusters with 1 rows is gone after the upgrade"]
    assert check_upgrade.counted("accounts") and not check_upgrade.counted("notes_fts_data") and not check_upgrade.counted("schema_migrations")


class _Done:
    def __init__(self, ok=True):
        self.returncode = 0 if ok else 1
        self.stdout = "State: ok (backend test)" if ok else "State: failed"
        self.stderr = ""


def _fake_check(tmp_path, monkeypatch, upgrade_sql="", rerun_sql="", rerun_fails=None, init_ok=True):
    """check_database with the backend replaced: the 'upgrade' runs ``upgrade_sql`` and records 0040, the second
    run of the migrations runs ``rerun_sql``."""
    db = _db(tmp_path / "notes.db", BASE)
    fresh = _db(tmp_path / "fresh.db", BASE)

    def fake_init(_python, _work, path):
        conn = sqlite3.connect(path)
        if upgrade_sql and not conn.execute("SELECT 1 FROM schema_migrations WHERE id = '0040_example'").fetchone():
            conn.executescript(upgrade_sql)
        conn.execute("INSERT OR IGNORE INTO schema_migrations VALUES ('0040_example', 'applied')")
        conn.commit()
        conn.close()
        return _Done(init_ok)

    seen = {}

    def fake_rerun(_python, _work, path, ids=None):
        seen["ids"] = ids
        if rerun_sql:
            _db(path, rerun_sql)
        return (rerun_fails or []), ""

    monkeypatch.setattr(check_upgrade, "init_db", fake_init)
    monkeypatch.setattr(check_upgrade, "rerun_migrations", fake_rerun)
    result = check_upgrade.check_database("example", db, check_upgrade.schema_of(fresh), Path(sys.executable), tmp_path)
    return result, seen


def test_a_clean_upgrade_passes(tmp_path, monkeypatch):
    result, seen = _fake_check(tmp_path, monkeypatch, upgrade_sql="UPDATE accounts SET color = '#fff';")
    assert result.ok, result.problems
    assert result.applied == ["0040_example"] and seen["ids"] == ["0040_example"]   # only what this upgrade applied runs again


def test_a_migration_that_loses_rows_fails(tmp_path, monkeypatch):
    result, _ = _fake_check(tmp_path, monkeypatch, upgrade_sql="DELETE FROM accounts WHERE name = 'Bluefield Energy';")
    assert result.problems == ["table accounts lost rows: 2 before, 1 after"]


def test_a_migration_that_is_not_idempotent_fails(tmp_path, monkeypatch):
    result, _ = _fake_check(tmp_path, monkeypatch, rerun_sql="INSERT INTO accounts (name) VALUES ('Acme Retail');")
    assert result.problems == ["a second run of the migrations changed row counts (not idempotent): accounts: 2 -> 3"]
    (tmp_path / "fails").mkdir()
    result, _ = _fake_check(tmp_path / "fails", monkeypatch, rerun_fails=[["0040_example", "OperationalError: duplicate column name: color"]])
    assert result.problems == ["migration 0040_example is not idempotent: a second run fails (OperationalError: duplicate column name: color)"]
    (tmp_path / "schema").mkdir()
    result, _ = _fake_check(tmp_path / "schema", monkeypatch, rerun_sql="ALTER TABLE accounts ADD COLUMN extra TEXT;")
    assert any("changed the schema (not idempotent)" in p for p in result.problems)


def test_a_failed_upgrade_stops_the_check(tmp_path, monkeypatch):
    result, _ = _fake_check(tmp_path, monkeypatch, init_ok=False)
    assert len(result.problems) == 1 and result.problems[0].startswith("the upgrade did not finish")


def test_a_real_database_is_copied_and_never_written(tmp_path):
    original = _db(tmp_path / "real.db", BASE)
    before = original.read_bytes(), original.stat().st_mtime_ns
    copy = tmp_path / "copy.db"
    check_upgrade.copy_database(original, copy)
    _db(copy, "INSERT INTO accounts (name) VALUES ('Harbor Insurance');")
    assert (original.read_bytes(), original.stat().st_mtime_ns) == before
    assert check_upgrade.row_counts(copy)["accounts"] == 3 and check_upgrade.row_counts(original)["accounts"] == 2


def test_a_path_with_hash_or_question_mark_copies_the_named_file(tmp_path):
    """A plain ``file:<path>?mode=ro`` URI cuts the path at "#": it opened (and created) another, empty file and
    the check passed on that. The copy must come from the file that was named, read-only."""
    folder = tmp_path / "backup #1?"
    folder.mkdir()
    original = _db(folder / "notes.db", BASE)
    copy = tmp_path / "copy.db"
    check_upgrade.copy_database(original, copy)
    assert check_upgrade.row_counts(copy)["accounts"] == 2
    assert sorted(p.name for p in tmp_path.iterdir()) == ["backup #1?", "copy.db"]   # nothing else was created


def test_the_last_release_upgrades_to_the_current_code():
    """The real check on the newest snapshot: every migration added since the last release is applied, compared with
    a fresh install, checked for lost rows and run a second time."""
    newest = [p for p in check_upgrade.snapshots() if p.stem.startswith("v")][-1]
    done = subprocess.run([sys.executable, str(SCRIPT), "--only", newest.stem, "--python", sys.executable],
                          cwd=ROOT, capture_output=True, text=True, timeout=600)
    assert done.returncode == 0, done.stdout + done.stderr
    assert f"ok   {newest.stem}" in done.stdout and "1 of 1 databases upgrade cleanly" in done.stdout
