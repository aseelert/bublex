#!/usr/bin/env python3
"""Build the small example database of a release for the upgrade check (issue #95).

Usage (from the repository root):
    python3 scripts/release/build_upgrade_snapshot.py v2.4.0          # one release (its tag)
    python3 scripts/release/build_upgrade_snapshot.py v2.5.0 --ref HEAD   # the release being cut, before its tag exists
    python3 scripts/release/build_upgrade_snapshot.py --all           # every v* tag
    python3 scripts/release/build_upgrade_snapshot.py --all --python backend/venv/bin/python

For each tag it takes the ``backend`` folder of that tag (``git archive``, nothing in this checkout changes),
creates a fresh database with that release's own ``scripts/init_db.py``, adds a few rows of fictional example
data with that release's own models (``db.add(...)``, so the free note limit sees them) and writes the result as
SQL to ``backend/app/tests/fixtures/release_snapshots/<tag>.sql``. ``scripts/release/check_upgrade.py`` then
upgrades every snapshot with the current code.

Run it once per release, in the release pull request (CLAUDE.md section 8: ``--ref HEAD``, the code being released),
and commit the new file with it. The work
happens in a temporary folder with its own ``HOME``: the real database and ``~/.bublex`` are never touched.
Example data only: Acme Retail, Bluefield Energy, Alex Morgan, Priya Nair.
"""
from __future__ import annotations

import argparse
import io
import os
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "backend" / "app" / "tests" / "fixtures" / "release_snapshots"
DEFAULT_PYTHON = ROOT / "backend" / "venv" / "bin" / "python"

# Runs inside the release's backend folder, with that release's models. Only fields the release knows are set.
SEED = r'''
import datetime
import os
import sys

sys.path.insert(0, os.getcwd())
import app.main  # noqa: F401  registers every model, as in production
from app import models as M
from app.database import SessionLocal


def make(cls, **values):
    known = {a.key for a in cls.__mapper__.attrs}
    return cls(**{k: v for k, v in values.items() if k in known})


def status(name):
    return getattr(M.ActionItemStatus, name) if hasattr(M, "ActionItemStatus") else name.lower()


db = SessionLocal()
try:
    acme = make(M.Account, name="Acme Retail", regional_zuordnung="North", color="#DCEBFF", icon_name="Building2")
    bluefield = make(M.Account, name="Bluefield Energy", color="#E3F6E8")
    alex = make(M.Person, name="Alex Morgan", title="Solution Architect", email="alex.morgan@example.com", show_in_main_filter=True)
    priya = make(M.Person, name="Priya Nair", title="Account Manager", email="priya.nair@example.com")
    db.add_all([acme, bluefield, alex, priya])
    db.flush()
    if hasattr(acme, "assigned_persons"):
        acme.assigned_persons = [alex, priya]
        bluefield.assigned_persons = [priya]
    contact = None
    if hasattr(M, "Customer"):
        contact = make(M.Customer, name="Jordan Lee", title="Head of IT", email="jordan.lee@example.com")
        db.add(contact)
        db.flush()
        if hasattr(contact, "accounts"):
            contact.accounts = [acme]

    kickoff = make(M.Note, account_id=acme.id, title="Kick-off with Acme Retail",
                   content="<p>Agreed on the pilot scope. Next meeting on 12.01.2027.</p>", meeting_type="customer", position=0)
    pricing = make(M.Note, account_id=acme.id, title="Pricing details", content="<p>Discount discussed, see the offer.</p>",
                   meeting_type="internal", position=1, is_sensitive=True)
    old = make(M.Note, account_id=acme.id, title="Status before the pilot", content="<p>Old status.</p>",
               meeting_type="internal", position=2, is_archived=True)
    visit = make(M.Note, account_id=bluefield.id, title="Site visit at Bluefield Energy",
                 content="<p>Walked through the data centre.</p>", meeting_type="onsite", position=0, location_city="Hamburg")
    db.add_all([kickoff, pricing, old, visit])
    db.flush()
    db.add_all([M.NoteTag(note_id=kickoff.id, tag_name="pilot"), M.NoteTag(note_id=visit.id, tag_name="onsite")])
    db.add(M.NoteAssignment(note_id=kickoff.id, person_id=alex.id))
    if contact is not None and hasattr(kickoff, "assigned_customers"):
        kickoff.assigned_customers = [contact]

    plan = make(M.ActionItem, account_id=acme.id, title="Send the pilot plan", status=status("OPEN"),
                due_date=datetime.date(2027, 1, 12), position=0)
    done = make(M.ActionItem, account_id=bluefield.id, title="Book the site visit", status=status("COMPLETED"), position=0)
    db.add_all([plan, done])
    db.flush()
    if hasattr(M, "ActionItemNote"):
        db.add(M.ActionItemNote(action_item_id=plan.id, note_id=kickoff.id))
    if hasattr(M, "ActionItemPerson"):
        db.add(M.ActionItemPerson(action_item_id=plan.id, person_id=alex.id))

    if hasattr(M, "Opportunity"):
        deal = make(M.Opportunity, account_id=acme.id, title="Acme Retail pilot", link="https://crm.example.com/opportunity/1",
                    stage="propose", amount=25000.0, currency="EUR", position=0)
        db.add(deal)
        db.flush()
        if hasattr(M, "OpportunityNote"):
            db.add(M.OpportunityNote(opportunity_id=deal.id, note_id=kickoff.id))

    goal_model = getattr(M, "Goal", None)
    if goal_model is None:
        try:
            from app.models.goal import Goal as goal_model  # noqa: N813
        except ImportError:
            goal_model = None
    if goal_model is not None:
        goal = make(goal_model, title="Grow the retail accounts", goal_text="Two new pilots in 2027.", year=2027, position=0)
        db.add(goal)
        db.flush()
        try:
            from app.models.goal import GoalAchievement
            db.add(make(GoalAchievement, goal_id=goal.id, title="Pilot agreed with Acme Retail", note_id=kickoff.id,
                        achieved_on=datetime.date(2026, 12, 1)))
        except ImportError:
            pass
    db.commit()
finally:
    db.close()
print("seeded")
'''


def _git(*args: str) -> bytes:
    return subprocess.run(["git", *args], cwd=ROOT, check=True, capture_output=True).stdout


def release_tags() -> list:
    tags = _git("tag", "--list", "v*", "--sort=creatordate").decode().split()
    return [t for t in tags if t.count(".") == 2]


def dump(db_path: Path) -> str:
    """The database as SQL that every SQLite restores the same way.

    ``iterdump`` writes full-text tables (``notes_fts``) as a direct write into ``sqlite_master`` plus their
    internal tables, which newer SQLite versions refuse to load. Here they are written as ``CREATE VIRTUAL TABLE``
    and their rows as plain inserts, after the other tables."""
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        virtual = conn.execute("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE VIRTUAL TABLE%'").fetchall()
        shadow = {f"{name}_{part}" for name, _ in virtual for part in ("data", "idx", "content", "docsize", "config")}
        names = {name for name, _ in virtual}

        def skip(line: str) -> bool:
            if line.startswith("PRAGMA writable_schema"):
                return True
            if line.startswith(("INSERT INTO sqlite_master", "INSERT INTO sqlite_schema")):
                return any(f"'{name}'" in line for name in names)
            if any(line.startswith((f'INSERT INTO "{name}" VALUES', f"INSERT INTO '{name}' VALUES")) for name in names):
                return True            # some Python versions dump the rows of the virtual table too; written below
            for table in shadow:
                if line.startswith((f"CREATE TABLE '{table}'", f'CREATE TABLE "{table}"', f"CREATE TABLE IF NOT EXISTS '{table}'",
                                    f'INSERT INTO "{table}"', f"INSERT INTO '{table}'")):
                    return True
            return False

        lines = [line for line in conn.iterdump() if not skip(line)]
        extra = []
        for name, sql in virtual:
            extra.append(sql + ";")
            columns = [row[1] for row in conn.execute(f'PRAGMA table_info("{name}")')]
            selected = ", ".join(["quote(rowid)"] + [f'quote("{c}")' for c in columns])
            for row in conn.execute(f'SELECT {selected} FROM "{name}" ORDER BY rowid'):
                extra.append(f'INSERT INTO "{name}"(rowid, {", ".join(columns)}) VALUES({", ".join(row)});')
        end = len(lines) - 1 if lines and lines[-1] == "COMMIT;" else len(lines)
        return "\n".join(lines[:end] + extra + lines[end:]) + "\n"
    finally:
        conn.close()


def build(tag: str, python: Path, out_dir: Path, ref: str = "") -> Path:
    """The snapshot named ``tag``, built from ``ref`` (default: the tag itself)."""
    ref = ref or tag
    commit = _git("rev-list", "-n", "1", ref).decode().strip()
    with tempfile.TemporaryDirectory(prefix=f"bublex-snapshot-{tag}-") as tmp:
        work = Path(tmp)
        with tarfile.open(fileobj=io.BytesIO(_git("archive", "--format=tar", ref, "backend"))) as archive:
            archive.extractall(work, filter="data")
        backend = work / "backend"
        db_path = work / "data" / "notes.db"
        db_path.parent.mkdir()
        env = {
            "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
            "HOME": str(work / "home"),                       # the release must not see ~/.bublex
            "DATABASE_URL": f"sqlite:///{db_path}",
            "BUBLEX_LOGIN": "off",
            "BUBLEX_DATA_DIR": str(work / "data"),
            "PYTHONDONTWRITEBYTECODE": "1",
        }
        (work / "home").mkdir()
        init = subprocess.run([str(python), "scripts/init_db.py", "--db", str(db_path)], cwd=backend, env=env, capture_output=True, text=True)
        if init.returncode != 0 or "State: ok" not in init.stdout:
            raise SystemExit(f"{tag}: init_db failed\n{init.stdout}\n{init.stderr}")
        seed = subprocess.run([str(python), "-c", SEED], cwd=backend, env=env, capture_output=True, text=True)
        if seed.returncode != 0 or "seeded" not in seed.stdout:
            raise SystemExit(f"{tag}: seeding failed\n{seed.stdout}\n{seed.stderr}")
        version = init.stdout.rsplit("(backend ", 1)[-1].split(")", 1)[0]
        header = (
            f"-- Bublex {tag} (commit {commit[:7]}, backend {version}): a fresh database of that release with a few rows\n"
            f"-- of fictional example data. Built {date.today().isoformat()} by scripts/release/build_upgrade_snapshot.py;\n"
            "-- upgraded by scripts/release/check_upgrade.py. Do not edit by hand: build it again.\n"
        )
        out_dir.mkdir(parents=True, exist_ok=True)
        target = out_dir / f"{tag}.sql"
        target.write_text(header + dump(db_path), encoding="utf-8")
        return target


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("tags", nargs="*", help="release tags such as v2.4.0")
    parser.add_argument("--all", action="store_true", help="every release tag (v*)")
    parser.add_argument("--python", default=str(DEFAULT_PYTHON), help="Python with the backend packages (default: backend/venv)")
    parser.add_argument("--out", default=str(OUT_DIR), help="folder for the .sql files")
    parser.add_argument("--ref", default="", help="build from this commit instead of the tag (one tag only), e.g. HEAD in the release PR")
    args = parser.parse_args(argv)
    tags = release_tags() if args.all else args.tags
    if not tags:
        parser.error("name a tag or use --all")
    if args.ref and len(tags) != 1:
        parser.error("--ref needs exactly one tag name")
    for tag in tags:
        path = build(tag, Path(os.path.abspath(args.python)), Path(args.out), args.ref)
        print(f"{tag}: {path.relative_to(ROOT) if path.is_relative_to(ROOT) else path} ({path.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
