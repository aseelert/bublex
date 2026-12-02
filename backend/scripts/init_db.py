"""
Initialize or upgrade the Bublex SQLite database
===================================================

Creates every table and applies all pending migrations (including built-in seed data
such as the system note templates). It is the same code path the backend runs on
start, so it is safe on an empty path, on a database from an older release, and on an
up-to-date database (idempotent). An existing database is copied to
``migration-backups/`` before anything is changed.

Usage (from the backend directory):
    venv/bin/python scripts/init_db.py                   # DATABASE_URL / default location
    venv/bin/python scripts/init_db.py --db /path/notes.db
    venv/bin/python scripts/init_db.py --status          # report only, change nothing

Exit code is 0 when the database is up to date, 1 when a migration failed.
"""
import argparse
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", help="SQLite file to initialize (sets DATABASE_URL)")
    parser.add_argument("--status", action="store_true", help="only report the migration state")
    args = parser.parse_args()
    if args.db:
        os.environ["DATABASE_URL"] = f"sqlite:///{os.path.abspath(args.db)}"

    import app.main  # noqa: F401  registers every model and router, as in production
    from app.database import DATABASE_URL, engine, init_db
    from app.migrations import migration_status

    print(f"Database: {DATABASE_URL}")
    if not args.status:
        init_db()
    status = migration_status(engine)
    for entry in status["migrations"]:
        print(f"  {entry['state']:<8} {entry['id']}")
    print(f"State: {status['state']} (backend {status['backend']['version']})")
    return 0 if status["state"] == "ok" else 1


if __name__ == "__main__":
    sys.exit(main())
