"""Migration 0006: databases with the old recurring_action_items table could not delete accounts."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "recurring_schema_migration.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.database import engine, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.migrations.registry import MIGRATIONS  # noqa: E402
from app.migrations.scripts import m0006_recurring_action_items_schema as m0006  # noqa: E402
from app.migrations.scripts import m0009_archive_activities as m0009  # noqa: E402

init_db()
client = TestClient(app, raise_server_exceptions=False)

LEGACY_DDL = """
CREATE TABLE recurring_action_items (
    id INTEGER NOT NULL PRIMARY KEY,
    account_id INTEGER NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
    title VARCHAR NOT NULL,
    description TEXT,
    recurrence_pattern VARCHAR(9) NOT NULL,
    recurrence_interval INTEGER NOT NULL DEFAULT 1,
    recurrence_day_of_week INTEGER,
    recurrence_day_of_month INTEGER,
    recurrence_month INTEGER,
    start_date DATE NOT NULL,
    end_date DATE,
    last_generated_date DATE,
    next_due_date DATE,
    is_active BOOLEAN,
    assigned_person_ids TEXT,
    note_ids TEXT,
    created_at DATETIME,
    updated_at DATETIME
)
"""


def _columns(conn):
    return [row[1] for row in conn.execute(text("PRAGMA table_info(recurring_action_items)"))]


def test_migration_is_registered_in_order():
    ids = [m.id for m in MIGRATIONS]
    assert ids.index("0006_recurring_action_items_schema") == ids.index("0005_attachment_marks") + 1


def test_fresh_table_is_left_alone():
    with engine.begin() as conn:
        before = _columns(conn)
        m0006.up(conn)
        assert _columns(conn) == before
        assert "recurring_action_items_legacy" not in {r[0] for r in conn.execute(text("SELECT name FROM sqlite_master"))}


def test_legacy_table_blocks_account_deletion_until_migrated():
    account_id = client.post("/api/accounts", json={"name": "Old schema"}).json()["id"]
    with engine.begin() as conn:
        conn.execute(text("DROP TABLE recurring_action_items"))
        conn.execute(text(LEGACY_DDL))
        conn.execute(text(
            "INSERT INTO recurring_action_items (id, account_id, title, recurrence_pattern, recurrence_day_of_week, start_date, next_due_date, is_active) "
            "VALUES (1, :a, 'Weekly sync', 'weekly', 2, '2026-10-01', '2026-11-02', 1)"), {"a": account_id})
        conn.execute(text(
            "INSERT INTO recurring_action_items (id, account_id, title, description, recurrence_pattern, recurrence_day_of_month, start_date, is_active) "
            "VALUES (2, :a, 'Monthly review', 'details', 'monthly', 15, '2026-10-01', 0)"), {"a": account_id})
        conn.execute(text(
            "INSERT INTO recurring_action_items (id, account_id, title, recurrence_pattern, start_date) "
            "VALUES (3, :a, 'Odd pattern', 'bi_weekly', '2026-10-05')"), {"a": account_id})

    assert client.delete(f"/api/accounts/{account_id}").status_code == 500  # the reported bug

    with engine.begin() as conn:
        m0006.up(conn)
        assert "recurrence_day" in _columns(conn) and "next_generation_date" in _columns(conn)
        assert "start_date" not in _columns(conn)
        rows = {r[0]: r for r in conn.execute(text(
            "SELECT id, title, description, recurrence_pattern, recurrence_day, is_active, next_generation_date FROM recurring_action_items"))}
        assert rows[1][1:] == ("Weekly sync", None, "WEEKLY", 2, 1, "2026-11-02")
        assert rows[2][1:] == ("Monthly review", "details", "MONTHLY", 15, 0, "2026-10-01")  # no next_due_date: falls back to start_date
        assert rows[3][3] == "WEEKLY"  # unknown legacy pattern falls back to weekly
        assert rows[3][5] == 1  # missing is_active -> active
        legacy = conn.execute(text("SELECT count(*), max(recurrence_day_of_month) FROM recurring_action_items_legacy")).one()
        assert tuple(legacy) == (3, 15)  # nothing lost: the old table is kept as-is
        index_names = {r[0] for r in conn.execute(text("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='recurring_action_items'"))}
        assert "ix_recurring_action_items_next_generation_date" in index_names

    # idempotent, and the application can use the table again (0009 adds the archive column the model now reads)
    with engine.begin() as conn:
        m0006.up(conn)
        m0009.up(conn)
        assert conn.execute(text("SELECT count(*) FROM recurring_action_items")).scalar() == 3
    assert len(client.get("/api/recurring-action-items", params={"account_id": account_id}).json()) == 3

    assert client.delete(f"/api/accounts/{account_id}").status_code == 204
    with engine.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM recurring_action_items WHERE account_id = :a"), {"a": account_id}).scalar() == 0
    assert client.get(f"/api/accounts/{account_id}").status_code == 404
