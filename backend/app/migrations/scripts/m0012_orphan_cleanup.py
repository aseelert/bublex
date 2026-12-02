"""
0012 — repair orphaned rows before foreign keys are enforced
============================================================

SQLite ignored FOREIGN KEY constraints until the app started setting
``PRAGMA foreign_keys=ON`` on every connection. Databases written in that time can
hold rows that point at a parent that no longer exists (an image of a deleted note,
a join row of a deleted person, ...). They are harmless while enforcement is off but
would make later writes to those rows fail, so they are repaired once here, following
the ``ON DELETE`` rule the schema already declares:

  * ``SET NULL``  -> the dangling column is set to NULL
  * ``CASCADE``   -> the orphan row is deleted
  * no action     -> set to NULL when the column allows it, otherwise the row is deleted

Deleting a row can orphan its own children, so the check repeats until it is clean.
Counts are logged per table and column. Orphans never raise: this migration only
reports and repairs, so startup is not blocked by old data. Idempotent: a clean
database is a single ``PRAGMA foreign_key_check`` that returns nothing.
"""
import logging
from collections import Counter
from typing import Dict, Tuple

from app.migrations.base import Migration

logger = logging.getLogger(__name__)

MAX_PASSES = 20  # a parent->child chain is only a few tables deep


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def repair_orphans(conn) -> Dict[str, int]:
    """Fix every foreign-key violation. Returns ``{"table.column: action": rows}``."""
    if conn.dialect.name != "sqlite":
        return {}

    fk_cache: Dict[str, Tuple[list, dict]] = {}

    def table_info(table: str):
        if table not in fk_cache:
            fks = {
                row[0]: (row[3], (row[6] or "NO ACTION").upper())  # id -> (from column, on_delete)
                for row in conn.exec_driver_sql(f"PRAGMA foreign_key_list({_quote(table)})").fetchall()
            }
            not_null = {row[1]: bool(row[3]) for row in conn.exec_driver_sql(f"PRAGMA table_info({_quote(table)})").fetchall()}
            fk_cache[table] = (fks, not_null)
        return fk_cache[table]

    report: Counter = Counter()
    for _ in range(MAX_PASSES):
        violations = conn.exec_driver_sql("PRAGMA foreign_key_check").fetchall()
        if not violations:
            break
        for table, rowid, _parent, fk_id in violations:
            if rowid is None:  # WITHOUT ROWID table: cannot be addressed, none exist in this schema
                logger.warning("Cannot repair orphan in %s (no rowid)", table)
                continue
            fks, not_null = table_info(table)
            column, on_delete = fks[fk_id]
            nullable = not not_null.get(column, False)
            if on_delete == "CASCADE" or not nullable:
                conn.exec_driver_sql(f"DELETE FROM {_quote(table)} WHERE rowid = ?", (rowid,))
                report[f"{table}.{column}: row deleted"] += 1
            else:
                conn.exec_driver_sql(f"UPDATE {_quote(table)} SET {_quote(column)} = NULL WHERE rowid = ?", (rowid,))
                report[f"{table}.{column}: set to NULL"] += 1
    else:
        if conn.exec_driver_sql("PRAGMA foreign_key_check").fetchall():
            logger.warning("Orphan repair stopped after %s passes; some orphans may remain", MAX_PASSES)

    if report:
        logger.warning(
            "Repaired orphaned rows before enforcing foreign keys: %s",
            "; ".join(f"{key} x{count}" for key, count in sorted(report.items())),
        )
    else:
        logger.info("No orphaned rows found")
    return dict(report)


def up(conn) -> None:
    repair_orphans(conn)


MIGRATION = Migration(
    id="0012_orphan_cleanup",
    description="Repair rows that reference a missing parent (left by SQLite not enforcing foreign keys); counts are logged",
    up=up,
)
