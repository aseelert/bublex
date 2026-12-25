"""Loading the Example starter moves its dates and timestamps forward by the days since it was built."""
import sqlite3

from app.api.starter import shift_dates


def test_shift_dates_moves_dates_and_timestamps(tmp_path):
    path = str(tmp_path / "live.db")
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE notes (id INTEGER PRIMARY KEY, due_date DATE, created_at DATETIME, updated_at DATETIME);
        CREATE TABLE action_items (id INTEGER PRIMARY KEY, due_date DATE, completed_at DATETIME);
        CREATE TABLE recurring_action_items (id INTEGER PRIMARY KEY, next_generation_date DATE, recurrence_day INTEGER);
        CREATE TABLE opportunities (id INTEGER PRIMARY KEY, last_checked DATE);
        CREATE TABLE schema_migrations (id TEXT, applied_at DATETIME);
        INSERT INTO notes VALUES (1, '2026-11-01', '2026-10-01 09:30:00.123456', NULL);
        INSERT INTO action_items VALUES (1, NULL, '2026-11-20T08:00:00');
        INSERT INTO recurring_action_items VALUES (1, '2026-11-25', 25), (2, '2026-11-25', NULL);
        INSERT INTO schema_migrations VALUES ('0001', '2026-01-01 00:00:00');
        """
    )
    conn.commit()
    conn.close()

    assert shift_dates(path, 10) == 10

    conn = sqlite3.connect(path)
    assert conn.execute("SELECT due_date, created_at, updated_at FROM notes").fetchone() == ("2026-11-11", "2026-10-11 09:30:00", None)
    assert conn.execute("SELECT completed_at FROM action_items").fetchone() == ("2026-11-30 08:00:00",)
    assert conn.execute("SELECT next_generation_date, recurrence_day FROM recurring_action_items").fetchall() == [("2026-12-05", 5), ("2026-12-05", None)]
    # bookkeeping is left alone
    assert conn.execute("SELECT applied_at FROM schema_migrations").fetchone() == ("2026-01-01 00:00:00",)
    conn.close()


def test_shift_dates_zero_days_changes_nothing(tmp_path):
    assert shift_dates(str(tmp_path / "unused.db"), 0) == 0
