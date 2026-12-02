"""
0006 — recurring activities schema
==================================

Older databases carry a ``recurring_action_items`` table from an earlier design
(``start_date``, ``next_due_date``, one column per weekday/day of month, ...). The
current model, the API and the daily generator use a simpler shape
(``recurrence_day``, ``next_generation_date``). On such databases every query on the
table fails — including the one that runs when an **account is deleted**, so deleting
an account returned a server error.

This migration rebuilds the table to the current shape:

* a healthy table (or a fresh install, where the table is created correctly) is left alone;
* otherwise a complete copy of the old table is kept as ``recurring_action_items_legacy``,
  then the table is recreated and existing rows are mapped across
  (day of week / day of month -> ``recurrence_day``, next due / start date ->
  ``next_generation_date``).

Idempotent; the pre-migration database copy taken by the runner covers the rest.
"""
from sqlalchemy import text

from app.migrations.base import Migration

TABLE = "recurring_action_items"
_WANTED = {"recurrence_day", "next_generation_date"}
_PATTERNS = "'DAILY','WEEKLY','BIWEEKLY','MONTHLY','QUARTERLY'"

_CREATE = """
CREATE TABLE recurring_action_items_new (
    id INTEGER NOT NULL,
    account_id INTEGER NOT NULL,
    title VARCHAR NOT NULL,
    description TEXT,
    recurrence_pattern VARCHAR(9) NOT NULL,
    recurrence_day INTEGER,
    is_active BOOLEAN NOT NULL,
    last_generated_date DATE,
    next_generation_date DATE NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    FOREIGN KEY(account_id) REFERENCES accounts (id) ON DELETE CASCADE
)
"""

_INDEXES = [
    "CREATE INDEX ix_recurring_action_items_recurrence_pattern ON recurring_action_items (recurrence_pattern)",
    "CREATE INDEX ix_recurring_action_items_id ON recurring_action_items (id)",
    "CREATE INDEX ix_recurring_action_items_is_active ON recurring_action_items (is_active)",
    "CREATE INDEX ix_recurring_action_items_account_id ON recurring_action_items (account_id)",
    "CREATE INDEX ix_recurring_action_items_next_generation_date ON recurring_action_items (next_generation_date)",
]


def _columns(conn) -> set:
    return {row[1] for row in conn.execute(text(f"PRAGMA table_info({TABLE})"))}


def _first_of(cols: set, *names: str, default: str = "NULL") -> str:
    present = [n for n in names if n in cols]
    return f"COALESCE({', '.join(present + [default])})" if present else default


def up(conn) -> None:
    cols = _columns(conn)
    if not cols or _WANTED <= cols:
        return  # fresh install or already the current shape

    conn.execute(text("DROP TABLE IF EXISTS recurring_action_items_legacy"))
    conn.execute(text(f"CREATE TABLE recurring_action_items_legacy AS SELECT * FROM {TABLE}"))

    conn.execute(text("DROP TABLE IF EXISTS recurring_action_items_new"))
    conn.execute(text(_CREATE))

    pattern = f"CASE WHEN UPPER(recurrence_pattern) IN ({_PATTERNS}) THEN UPPER(recurrence_pattern) ELSE 'WEEKLY' END" if "recurrence_pattern" in cols else "'WEEKLY'"
    day = _first_of(cols, "recurrence_day", "recurrence_day_of_week", "recurrence_day_of_month")
    next_date = _first_of(cols, "next_generation_date", "next_due_date", "start_date", default="DATE('now')")
    conn.execute(text(
        f"""
        INSERT INTO recurring_action_items_new
            (id, account_id, title, description, recurrence_pattern, recurrence_day, is_active,
             last_generated_date, next_generation_date, created_at, updated_at)
        SELECT id, account_id, title, {_first_of(cols, 'description')}, {pattern}, {day},
               {_first_of(cols, 'is_active', default='1')}, {_first_of(cols, 'last_generated_date')}, {next_date},
               {_first_of(cols, 'created_at', default='CURRENT_TIMESTAMP')}, {_first_of(cols, 'updated_at', default='CURRENT_TIMESTAMP')}
        FROM {TABLE}
        """
    ))

    conn.execute(text(f"DROP TABLE {TABLE}"))
    conn.execute(text(f"ALTER TABLE recurring_action_items_new RENAME TO {TABLE}"))
    for statement in _INDEXES:
        conn.execute(text(statement))


MIGRATION = Migration(
    id="0006_recurring_action_items_schema",
    description="Rebuild recurring_action_items to the current shape (fixes account deletion on older databases); the old table is kept as recurring_action_items_legacy",
    up=up,
)
