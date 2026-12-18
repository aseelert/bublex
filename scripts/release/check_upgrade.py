#!/usr/bin/env python3
"""Check that the current code upgrades every older database safely (issue #95).

Usage (from the repository root):
    python3 scripts/release/check_upgrade.py                              # every snapshot in the fixtures
    python3 scripts/release/check_upgrade.py --database ~/copy/notes.db   # also a COPY of a real database
    python3 scripts/release/check_upgrade.py --only v2.4.0 --python backend/venv/bin/python

Snapshots: ``backend/app/tests/fixtures/release_snapshots/<tag>.sql`` (one per release, built with
``scripts/release/build_upgrade_snapshot.py``) and the older ``legacy_db_2026-09-28.sql``.

For every snapshot, in a temporary folder:
  1. restore it and count the rows of every table;
  2. upgrade it with the current ``backend/scripts/init_db.py`` (the same code the backend runs at start);
     it must end with ``State: ok``;
  3. compare the schema with a fresh install of the current code: tables, columns, indexes and triggers must
     be the same. A model change without a migration shows up here (missing migration). Differences in a
     column's type affinity, NOT NULL or primary key are printed as warnings (``--strict``: problems);
  4. ``PRAGMA integrity_check`` must say ``ok`` and ``PRAGMA foreign_key_check`` must find nothing;
  5. no table may lose rows, and no table may disappear;
  6. run the ``up()`` of every migration this upgrade applied a second time: it must not fail and must change
     neither the schema nor a row count (not idempotent otherwise); a second ``init_db`` must still end ``ok``.
     ``--rerun-all`` runs every registered migration again, also those the snapshot had already.

``--database PATH`` copies that database first (SQLite online backup, opened read-only) and checks the copy; the
original is never written to, and the check fails if its size or modification time changed. Use a copy anyway.

Exit code 0 = every check passed, 1 = a problem (each one is printed), 2 = wrong use.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Tuple

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
FIXTURES = BACKEND / "app" / "tests" / "fixtures"
SNAPSHOT_DIR = FIXTURES / "release_snapshots"
LEGACY_SNAPSHOTS = [FIXTURES / "legacy_db_2026-09-28.sql"]
DEFAULT_PYTHON = BACKEND / "venv" / "bin" / "python"

# Bookkeeping tables: they grow or change on purpose during an upgrade, or belong to SQLite / the FTS index.
NOT_COUNTED = {"schema_migrations", "sqlite_sequence", "sqlite_stat1", "sqlite_stat4"}
NOT_COUNTED_PREFIXES = ("notes_fts",)
# Tables a migration may shrink on purpose, with the reason. Keep this short; every entry needs a reason.
MAY_SHRINK: Dict[str, str] = {}
# Tables a migration may drop on purpose (renamed or replaced), with the reason.
MAY_DROP: Dict[str, str] = {}


# --------------------------------------------------------------------------- reading a database

def _q(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def schema_of(db_path: Path) -> Dict[str, object]:
    """Tables -> columns (name, type, notnull, pk), indexes (name -> table, columns, unique) and trigger names."""
    conn = sqlite3.connect(db_path)
    try:
        tables: Dict[str, List[Tuple[str, str, int, int]]] = {}
        for (name,) in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"):
            columns = conn.execute(f"PRAGMA table_info({_q(name)})").fetchall()
            tables[name] = sorted((c[1], (c[2] or "").upper(), int(c[3]), int(c[5])) for c in columns)
        indexes: Dict[str, Tuple[str, Tuple[str, ...], int]] = {}
        for name, table in conn.execute("SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_autoindex_%'"):
            columns = tuple(row[2] or "" for row in conn.execute(f"PRAGMA index_info({_q(name)})"))
            unique = next((int(row[2]) for row in conn.execute(f"PRAGMA index_list({_q(table)})") if row[1] == name), 0)
            indexes[name] = (table, columns, unique)
        triggers = sorted(r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'trigger'"))
        return {"tables": tables, "indexes": indexes, "triggers": triggers}
    finally:
        conn.close()


def counted(table: str) -> bool:
    return table not in NOT_COUNTED and not table.startswith(NOT_COUNTED_PREFIXES)


def row_counts(db_path: Path) -> Dict[str, int]:
    conn = sqlite3.connect(db_path)
    try:
        names = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")]
        return {name: conn.execute(f"SELECT count(*) FROM {_q(name)}").fetchone()[0] for name in sorted(names) if counted(name)}
    finally:
        conn.close()


def integrity_problems(db_path: Path) -> List[str]:
    conn = sqlite3.connect(db_path)
    try:
        problems = []
        result = [r[0] for r in conn.execute("PRAGMA integrity_check")]
        if result != ["ok"]:
            problems.append("integrity_check: " + "; ".join(result[:5]))
        dangling = conn.execute("PRAGMA foreign_key_check").fetchall()
        if dangling:
            problems.append(f"foreign_key_check: {len(dangling)} rows point at nothing, first: {dangling[0]}")
        return problems
    finally:
        conn.close()


def applied_migrations(db_path: Path) -> List[str]:
    conn = sqlite3.connect(db_path)
    try:
        return [r[0] for r in conn.execute("SELECT id FROM schema_migrations WHERE status = 'applied' ORDER BY id")]
    except sqlite3.OperationalError:
        return []
    finally:
        conn.close()


# --------------------------------------------------------------------------- comparing

def schema_differences(upgraded: Dict[str, object], fresh: Dict[str, object]) -> List[str]:
    """What the upgraded database has or lacks compared with a fresh install (tables, columns, indexes,
    triggers). Empty = the same. Column details are in ``column_differences``."""
    out: List[str] = []
    up_tables, new_tables = upgraded["tables"], fresh["tables"]
    for table in sorted(set(new_tables) - set(up_tables)):
        out.append(f"table {table} is missing after the upgrade (a model without a migration?)")
    for table in sorted(set(up_tables) - set(new_tables)):
        out.append(f"table {table} exists after the upgrade but not in a fresh install")
    for table in sorted(set(up_tables) & set(new_tables)):
        up_cols = {c[0]: c for c in up_tables[table]}
        new_cols = {c[0]: c for c in new_tables[table]}
        for col in sorted(set(new_cols) - set(up_cols)):
            out.append(f"column {table}.{col} is missing after the upgrade (a model change without a migration?)")
        for col in sorted(set(up_cols) - set(new_cols)):
            out.append(f"column {table}.{col} exists after the upgrade but not in a fresh install")
    up_idx, new_idx = upgraded["indexes"], fresh["indexes"]
    for name in sorted(set(new_idx) - set(up_idx)):
        out.append(f"index {name} on {new_idx[name][0]} is missing after the upgrade")
    for name in sorted(set(up_idx) - set(new_idx)):
        out.append(f"index {name} on {up_idx[name][0]} exists after the upgrade but not in a fresh install")
    for name in sorted(set(up_idx) & set(new_idx)):
        if up_idx[name] != new_idx[name]:
            out.append(f"index {name} differs (upgraded {up_idx[name]}, fresh {new_idx[name]})")
    for name in sorted(set(fresh["triggers"]) - set(upgraded["triggers"])):
        out.append(f"trigger {name} is missing after the upgrade")
    for name in sorted(set(upgraded["triggers"]) - set(fresh["triggers"])):
        out.append(f"trigger {name} exists after the upgrade but not in a fresh install")
    return out


def column_differences(upgraded: Dict[str, object], fresh: Dict[str, object]) -> List[str]:
    """Columns that exist in both but differ in primary key, NOT NULL or type affinity. SQLite cannot add a
    NOT NULL column without a default, so an upgraded column is often looser than a fresh one."""
    out: List[str] = []
    up_tables, new_tables = upgraded["tables"], fresh["tables"]
    for table in sorted(set(up_tables) & set(new_tables)):
        up_cols = {c[0]: c for c in up_tables[table]}
        new_cols = {c[0]: c for c in new_tables[table]}
        for col in sorted(set(up_cols) & set(new_cols)):
            _, up_type, up_nn, up_pk = up_cols[col]
            _, new_type, new_nn, new_pk = new_cols[col]
            if up_pk != new_pk:
                out.append(f"column {table}.{col}: primary key differs (upgraded {up_pk}, fresh {new_pk})")
            if up_nn != new_nn:
                out.append(f"column {table}.{col}: NOT NULL differs (upgraded {bool(up_nn)}, fresh {bool(new_nn)})")
            if _affinity(up_type) != _affinity(new_type):
                out.append(f"column {table}.{col}: type differs (upgraded {up_type or 'none'}, fresh {new_type or 'none'})")
    return out


def _affinity(declared: str) -> str:
    """SQLite's type affinity (section 3.1 of its manual): VARCHAR(20) and VARCHAR are the same column."""
    t = (declared or "").upper()
    if "INT" in t:
        return "INTEGER"
    if any(word in t for word in ("CHAR", "CLOB", "TEXT")):
        return "TEXT"
    if not t or "BLOB" in t:
        return "BLOB"
    if any(word in t for word in ("REAL", "FLOA", "DOUB")):
        return "REAL"
    return "NUMERIC"


def lost_rows(before: Dict[str, int], after: Dict[str, int]) -> List[str]:
    out = []
    for table, count in sorted(before.items()):
        if table not in after:
            if table not in MAY_DROP:
                out.append(f"table {table} with {count} rows is gone after the upgrade")
        elif after[table] < count and table not in MAY_SHRINK:
            out.append(f"table {table} lost rows: {count} before, {after[table]} after")
    return out


def changed_counts(before: Dict[str, int], after: Dict[str, int]) -> List[str]:
    return [f"{table}: {before.get(table)} -> {after.get(table)}" for table in sorted(set(before) | set(after)) if before.get(table) != after.get(table)]


# --------------------------------------------------------------------------- running the backend

def _env(work: Path, db_path: Path) -> Dict[str, str]:
    home = work / "home"
    home.mkdir(exist_ok=True)
    return {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "HOME": str(home),                                   # never the real ~/.bublex
        "DATABASE_URL": f"sqlite:///{db_path}",
        "BUBLEX_LOGIN": "off",
        "BUBLEX_DATA_DIR": str(db_path.parent),
        "BUBLEX_STATE_DIR": str(home / "state"),
        "BUBLEX_AUTH_DB": str(home / "auth.db"),
        "PYTHONDONTWRITEBYTECODE": "1",
    }


def init_db(python: Path, work: Path, db_path: Path) -> subprocess.CompletedProcess:
    return subprocess.run([str(python), "scripts/init_db.py", "--db", str(db_path)], cwd=BACKEND,
                          env=_env(work, db_path), capture_output=True, text=True)


RERUN = r'''
import json, sys
sys.path.insert(0, ".")
import app.main  # noqa: F401
from app.database import begin_without_foreign_keys, engine
from app.migrations.registry import MIGRATIONS
wanted = set(json.loads(sys.argv[1])) if len(sys.argv) > 1 else None
failed = []
for migration in MIGRATIONS:
    if wanted is not None and migration.id not in wanted:
        continue
    try:
        if migration.transactional:
            with begin_without_foreign_keys(engine) as conn:
                migration.up(conn)
        else:
            migration.up(None)
    except Exception as exc:  # noqa: BLE001
        failed.append([migration.id, f"{type(exc).__name__}: {exc}"])
print("RERUN " + json.dumps(failed))
'''


def rerun_migrations(python: Path, work: Path, db_path: Path, ids: Optional[List[str]] = None) -> Tuple[Optional[List[List[str]]], str]:
    """Run the ``up()`` of the given migrations (all when None) again on an upgraded database. Returns (failures, output)."""
    command = [str(python), "-c", RERUN] + ([json.dumps(ids)] if ids is not None else [])
    done = subprocess.run(command, cwd=BACKEND, env=_env(work, db_path), capture_output=True, text=True)
    for line in done.stdout.splitlines():
        if line.startswith("RERUN "):
            return json.loads(line[len("RERUN "):]), done.stdout + done.stderr
    return None, done.stdout + done.stderr


# --------------------------------------------------------------------------- one database

@dataclass
class Result:
    name: str
    problems: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    applied: List[str] = field(default_factory=list)
    rows_before: int = 0
    rows_after: int = 0

    @property
    def ok(self) -> bool:
        return not self.problems


# The keyword index tokenizers of the backend, best first (backend/app/services/fts_service.py, _TOKENIZERS).
FTS_TOKENIZERS = ("trigram case_sensitive 0 remove_diacritics 1", "trigram case_sensitive 0")
_FTS_CREATE = re.compile(r"^(CREATE VIRTUAL TABLE (\S+) USING fts5\(.*?tokenize\s*=\s*')([^']*)(')", re.MULTILINE)


def _tokenizer_works(conn: sqlite3.Connection, tokenizer: str) -> bool:
    try:
        conn.execute(f"CREATE VIRTUAL TABLE temp.tokenizer_probe USING fts5(x, tokenize = '{tokenizer}')")
    except sqlite3.OperationalError:
        return False
    conn.execute("DROP TABLE temp.tokenizer_probe")
    return True


def portable_sql(sql: str, conn: sqlite3.Connection) -> Tuple[str, List[str]]:
    """The snapshot SQL with every FTS5 tokenizer this SQLite cannot construct replaced by the best one it can.

    A snapshot made on a newer SQLite names ``remove_diacritics``, which needs SQLite 3.45; on 3.40 (Debian
    bookworm, the Docker image) the restore would stop at the CREATE VIRTUAL TABLE. The backend does the same
    for a database file (``fts_service.drop_unreadable_fts`` and ``ensure_fts``). Returns the SQL and a note per
    replaced tokenizer."""
    notes: List[str] = []

    def replace(match: "re.Match[str]") -> str:
        wanted = match.group(3)
        if _tokenizer_works(conn, wanted):
            return match.group(0)
        usable = next((t for t in FTS_TOKENIZERS if t != wanted and _tokenizer_works(conn, t)), None)
        if usable is None:
            return match.group(0)      # nothing better: the restore fails and says why
        notes.append(f"{match.group(2)}: tokenizer '{wanted}' is not available in SQLite {sqlite3.sqlite_version}, restored with '{usable}'")
        return match.group(1) + usable + match.group(4)

    return _FTS_CREATE.sub(replace, sql), notes


def restore_sql(sql_file: Path, target: Path) -> List[str]:
    """Restore a snapshot into ``target``. Returns notes about what had to be adapted to this SQLite."""
    conn = sqlite3.connect(target)
    try:
        sql, notes = portable_sql(sql_file.read_text(encoding="utf-8"), conn)
        conn.executescript(sql)
        conn.commit()
        return notes
    finally:
        conn.close()


def copy_database(original: Path, target: Path) -> None:
    """A consistent copy through SQLite's online backup, with the original opened read-only."""
    # as_uri() escapes "#", "?" and "%": a plain f"file:{path}" would cut the path at "#" and copy another file.
    source = sqlite3.connect(f"{original.resolve().as_uri()}?mode=ro", uri=True)
    try:
        dest = sqlite3.connect(target)
        try:
            source.backup(dest)
        finally:
            dest.close()
    finally:
        source.close()


def check_database(name: str, db_path: Path, fresh_schema: Dict[str, object], python: Path, work: Path,
                   strict: bool = False, rerun_all: bool = False) -> Result:
    result = Result(name)
    before = row_counts(db_path)
    already = set(applied_migrations(db_path))
    result.rows_before = sum(before.values())

    first = init_db(python, work, db_path)
    if first.returncode != 0 or "State: ok" not in first.stdout:
        result.problems.append("the upgrade did not finish (init_db): " + _tail(first.stdout + first.stderr))
        return result
    result.applied = [m for m in applied_migrations(db_path) if m not in already]
    after = row_counts(db_path)
    result.rows_after = sum(after.values())
    upgraded_schema = schema_of(db_path)
    result.problems += schema_differences(upgraded_schema, fresh_schema)
    (result.problems if strict else result.warnings).extend(column_differences(upgraded_schema, fresh_schema))
    result.problems += integrity_problems(db_path)
    result.problems += lost_rows(before, after)

    schema_once = schema_of(db_path)
    failures, output = rerun_migrations(python, work, db_path, None if rerun_all else result.applied)
    if failures is None:
        result.problems.append("running the migrations a second time did not finish: " + _tail(output))
    else:
        result.problems += [f"migration {mid} is not idempotent: a second run fails ({error})" for mid, error in failures]
        changes = changed_counts(after, row_counts(db_path))
        if changes:
            result.problems.append("a second run of the migrations changed row counts (not idempotent): " + ", ".join(changes[:8]))
        drift = schema_differences(schema_of(db_path), schema_once) + column_differences(schema_of(db_path), schema_once)
        if drift:
            result.problems.append("a second run of the migrations changed the schema (not idempotent): " + "; ".join(drift[:5]))
    second = init_db(python, work, db_path)
    if second.returncode != 0 or "State: ok" not in second.stdout:
        result.problems.append("a second start (init_db) failed: " + _tail(second.stdout + second.stderr))
    return result


def _tail(text: str, lines: int = 12) -> str:
    return " | ".join(line for line in text.strip().splitlines()[-lines:] if line.strip())


def snapshots(only: Optional[List[str]] = None) -> List[Path]:
    found = sorted(SNAPSHOT_DIR.glob("*.sql"), key=lambda p: _version_key(p.stem)) if SNAPSHOT_DIR.is_dir() else []
    paths = [p for p in LEGACY_SNAPSHOTS if p.exists()] + found
    if only:
        paths = [p for p in paths if p.stem in only or p.name in only]
    return paths


def _version_key(stem: str) -> Tuple:
    parts = stem.lstrip("v").split(".")
    return tuple(int(p) if p.isdigit() else 0 for p in parts)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--database", action="append", default=[], help="path of a COPY of a real notes.db (copied again before the check)")
    parser.add_argument("--only", action="append", default=[], help="only this snapshot (v2.4.0, legacy_db_2026-09-28)")
    parser.add_argument("--no-snapshots", action="store_true", help="check only the --database copies")
    parser.add_argument("--python", default=str(DEFAULT_PYTHON if DEFAULT_PYTHON.exists() else sys.executable),
                        help="Python with the backend packages (default: backend/venv, else this Python)")
    parser.add_argument("--strict", action="store_true", help="column differences (NOT NULL, type, primary key) fail too")
    parser.add_argument("--rerun-all", action="store_true", help="run every migration a second time, not only those this upgrade applied")
    parser.add_argument("--keep", action="store_true", help="keep the temporary folder (its path is printed)")
    args = parser.parse_args(argv)

    python = Path(os.path.abspath(args.python))
    work = Path(tempfile.mkdtemp(prefix="bublex-upgrade-check-"))
    results: List[Result] = []
    try:
        fresh = work / "fresh" / "notes.db"
        fresh.parent.mkdir()
        made = init_db(python, work, fresh)
        if made.returncode != 0 or "State: ok" not in made.stdout:
            print("A fresh install failed (init_db):\n" + made.stdout + made.stderr)
            return 1
        fresh_schema = schema_of(fresh)

        todo: List[Tuple[str, Path, Optional[Path]]] = []
        if not args.no_snapshots:
            todo += [(p.stem, p, None) for p in snapshots(args.only)]
            if not todo:
                print("No snapshot found" + (f" for {args.only}" if args.only else f" in {SNAPSHOT_DIR}"))
                return 2
        for raw in args.database:
            original = Path(os.path.expanduser(raw)).resolve()
            if not original.is_file():
                print(f"{raw}: no such file")
                return 2
            todo.append((f"copy of {original.name}", original, original))

        for index, (name, source, original) in enumerate(todo):
            folder = work / f"db{index}"
            folder.mkdir()
            db_path = folder / "notes.db"
            if original is None:
                for note in restore_sql(source, db_path):
                    print(f"note: {name}: {note}")
                results.append(check_database(name, db_path, fresh_schema, python, folder, args.strict, args.rerun_all))
                continue
            stamp = (original.stat().st_size, original.stat().st_mtime_ns)
            copy_database(original, db_path)
            result = check_database(name, db_path, fresh_schema, python, folder, args.strict, args.rerun_all)
            if (original.stat().st_size, original.stat().st_mtime_ns) != stamp:
                result.problems.append(f"the original {original} changed during the check")
            results.append(result)
    finally:
        if args.keep:
            print(f"Temporary folder kept: {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)

    for result in results:
        mark = "ok  " if result.ok else "FAIL"
        applied = f"{len(result.applied)} migrations applied" if result.applied else "nothing to apply"
        print(f"{mark} {result.name}: {applied}, rows {result.rows_before} -> {result.rows_after}")
        for problem in result.problems:
            print(f"       - {problem}")
        for warning in result.warnings:
            print(f"       warning: {warning}")
    failed = [r for r in results if not r.ok]
    print(f"\n{len(results) - len(failed)} of {len(results)} databases upgrade cleanly." if results else "Nothing checked.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
