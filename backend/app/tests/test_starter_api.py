"""Starter databases: the shipped files (content rules) and the REST scenario in its own process."""
import json
import os
import re
import sqlite3
import subprocess
import sys

import pytest

BACKEND = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
STARTER = os.path.join(BACKEND, "app", "starter")
SCENARIO = os.path.join(os.path.dirname(__file__), "scenario_starter_api.py")
HIGHLIGHTS = os.path.abspath(os.path.join(BACKEND, "..", "scripts", "demo", "data", "product_highlights.json"))


def _rows(name, sql):
    conn = sqlite3.connect(f"file:{os.path.join(STARTER, name + '.db')}?mode=ro", uri=True)
    try:
        return conn.execute(sql).fetchall()
    finally:
        conn.close()


def _count(name, table):
    return _rows(name, f"SELECT count(*) FROM {table}")[0][0]


def test_only_the_example_database_is_shipped():
    """No customer data in the repository: the plain Example database and no protected file."""
    assert os.path.exists(os.path.join(STARTER, "example.db"))
    assert not [n for n in os.listdir(STARTER) if n.endswith(".enc") or n == "horizon.db"]
    meta = json.load(open(os.path.join(STARTER, "meta.json")))
    assert set(meta) == {"example"}
    highlights = json.load(open(HIGHLIGHTS, encoding="utf-8"))
    assert len(highlights) > 100 and set(highlights[0]) == {"product_name", "is_competitor"}  # product names only


def test_example_passes_the_integrity_check_and_carries_no_local_state():
    assert _rows("example", "PRAGMA integrity_check") == [("ok",)]
    assert _count("example", "mcp_settings") == 0  # a token must never ship
    assert _rows("example", "SELECT count(*) FROM notes WHERE embedding_status IS NOT NULL AND embedding_status != 'pending'")[0][0] == 0


def test_example_shows_every_function_with_fictional_data():
    assert _count("example", "accounts") >= 20  # the rich example: clusters, archived and personal accounts
    highlights = json.load(open(HIGHLIGHTS, encoding="utf-8"))
    wanted = sorted((h["product_name"], int(h["is_competitor"])) for h in highlights)
    assert sorted(_rows("example", "SELECT product_name, is_competitor FROM product_highlights")) == wanted
    assert _count("example", "persons") >= 20
    assert _count("example", "customers") >= 3
    assert _count("example", "notes") >= 100 and _count("example", "note_tags") > 0
    assert {r[0] for r in _rows("example", "SELECT DISTINCT link_type FROM note_links")} >= {"follows", "references", "blocks", "related"}
    assert _rows("example", "SELECT count(*) FROM notes WHERE is_sensitive = 1")[0][0] >= 1
    assert _rows("example", "SELECT count(*) FROM action_items WHERE is_archived = 1")[0][0] >= 1
    assert _rows("example", "SELECT count(*) FROM action_items WHERE due_time IS NOT NULL AND due_end_time IS NOT NULL")[0][0] >= 1
    assert _count("example", "recurring_action_items") >= 1
    links = " ".join(r[0] or "" for r in _rows("example", "SELECT link FROM opportunities"))
    assert "box.com" in links and "mural.co" in links
    everything = json.dumps(_rows("example", "SELECT email FROM customers"))
    assert all(addr.endswith(("@example.com", ".example.com")) for addr in re.findall(r"[\w.+-]+@[\w.-]+", everything))
    assert "example.com" in links or "example" in links


@pytest.mark.parametrize("selector", ["protected", "not protected"])
def test_loading_scenarios_run_in_their_own_process(tmp_path, selector):
    """Loading replaces the process's database file, so each scenario gets its own process and empty database."""
    env = dict(os.environ)
    env.update(DATABASE_URL=f"sqlite:///{tmp_path / 'db' / 'notes.db'}", MILVUS_DATA_PATH=str(tmp_path / "milvus"),
               BACKUP_KEY_FILE=str(tmp_path / "keys" / "backup.key"))
    env.pop("BUBLEX_BACKUP_PASSPHRASE", None)
    (tmp_path / "db").mkdir()
    result = subprocess.run(
        [sys.executable, "-m", "pytest", SCENARIO, "-q", "-p", "no:cacheprovider", "-W", "ignore", "--tb=short", "-k", selector],
        capture_output=True, text=True, cwd=BACKEND, env=env, timeout=300,
    )
    assert result.returncode == 0, result.stdout[-6000:] + result.stderr[-2000:]
    assert " passed" in result.stdout and " failed" not in result.stdout
