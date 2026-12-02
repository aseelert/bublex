"""Sync rules: exact markers, the user's edits and deletions win, errors per item, one writing sync at a time."""
import json
import os
import sys
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_sync_rules.db')}"
if os.path.exists(os.environ["DATABASE_URL"][10:]):
    os.remove(os.environ["DATABASE_URL"][10:])
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import personal_sources_sync as S  # noqa: E402

init_db()


@pytest.fixture()
def setup(tmp_path):
    db = SessionLocal()
    acc = db.query(Account).filter(Account.name == "Rulesco").first()
    if not acc:
        acc = Account(name="Rulesco")
        db.add(acc)
        db.commit()
    loop = tmp_path / "loop"
    (loop / "data").mkdir(parents=True)

    def ledger(entries):
        (loop / "data" / "ledger.json").write_text(json.dumps({"seed": entries}))

    cfg = {"presales_loop": {"path": str(loop)}, "_state_file": str(tmp_path / "state.json")}
    yield db, acc, ledger, cfg
    db.close()


def entry(i, title, account="Rulesco", notes="first"):
    return {"id": i, "date": "2026-10-01", "account": account, "type": "workshop", "outcome": "held", "title": title, "notes": notes}


def notes_titled(db, title):
    return db.query(Note).filter(Note.title == f"2026-10-01 · {title}").all()


def test_keys_with_underscore_and_percent_are_literal(setup):
    db, acc, ledger, cfg = setup
    ledger([entry("k_1", "Underscore one"), entry("kx1", "Lookalike"), entry("p%1", "Percent")])
    rep = S.run_sync(db, cfg, ["presales_loop"], dry_run=False)
    assert rep["created"] == {"notes": 3} and rep["errors"] == []
    again = S.run_sync(db, cfg, ["presales_loop"], dry_run=False)
    assert again["created"] == {} and again["updated"] == {}                  # each finds exactly its own note


def test_user_edits_are_kept_and_deletions_are_not_undone(setup):
    db, acc, ledger, cfg = setup
    ledger([entry("e1", "Edited later"), entry("d1", "Deleted later")])
    S.run_sync(db, cfg, ["presales_loop"], dry_run=False)
    edited = notes_titled(db, "Edited later")[0]
    edited.content = "My own words.\n\n" + edited.content.splitlines()[-1]       # keeps the marker line
    db.delete(notes_titled(db, "Deleted later")[0])
    db.commit()
    ledger([entry("e1", "Edited later", notes="changed in the source"), entry("d1", "Deleted later")])
    rep = S.run_sync(db, cfg, ["presales_loop"], dry_run=False)
    assert rep["kept"] == {"your edited notes": 1, "notes you deleted": 1}
    assert rep["created"] == {} and rep["updated"] == {}
    assert notes_titled(db, "Edited later")[0].content.startswith("My own words.")
    assert notes_titled(db, "Deleted later") == []


def test_unedited_notes_still_follow_the_source(setup):
    db, acc, ledger, cfg = setup
    ledger([entry("u1", "Follows source")])
    S.run_sync(db, cfg, ["presales_loop"], dry_run=False)
    ledger([entry("u1", "Follows source", notes="new text from the source")])
    rep = S.run_sync(db, cfg, ["presales_loop"], dry_run=False)
    assert rep["updated"] == {"notes": 1} and "new text from the source" in notes_titled(db, "Follows source")[0].content


def test_bad_items_are_reported_and_the_rest_goes_in(setup):
    db, acc, ledger, cfg = setup
    ledger([{"date": "2026-10-01", "account": "Rulesco", "title": "No id"}, entry("ok1", "Fine entry")])
    rep = S.run_sync(db, dict(cfg, account_map={"Rulesco": "not-a-number"}), ["presales_loop"], dry_run=False)
    assert any("without an id" in e["error"] for e in rep["errors"])
    assert notes_titled(db, "Fine entry")                                    # matched by name despite the bad map


def test_one_writing_sync_at_a_time_and_dry_runs_are_free(setup):
    db, acc, ledger, cfg = setup
    ledger([entry("l1", "Lock test")])
    assert S.SYNC_LOCK.acquire(blocking=False)
    try:
        with pytest.raises(S.SyncBusy):
            S.run_sync(db, cfg, ["presales_loop"], dry_run=False)
        assert S.run_sync(db, cfg, ["presales_loop"], dry_run=True)["created"] == {"notes": 1}   # preview still works
    finally:
        S.SYNC_LOCK.release()
    assert not S.SYNC_LOCK.locked()


def test_schedule_releases_its_lock_when_the_status_file_fails(monkeypatch, tmp_path):
    from app.services import personal_sources_schedule as P

    monkeypatch.setattr("app.api.personal_sources.config_path", lambda: tmp_path / "missing-dir" / "ps.json")
    monkeypatch.setattr(P, "save_status", lambda *a: (_ for _ in ()).throw(OSError("disk full")))
    res = P.run_now("manual")
    assert res["ok"] is False and "disk full" in res["error"]
    assert not P._lock.locked()
    assert P.start_in_background("manual") is True                         # a new run can start again
    import time
    for _ in range(50):
        if not P._lock.locked():
            break
        time.sleep(0.05)
    assert not P._lock.locked()


def test_token_file_must_be_small_one_line_and_private(tmp_path):
    from app.services.monday_source import read_token

    tok = tmp_path / "token"
    tok.write_text("abc123\n")
    tok.chmod(0o600)
    assert read_token(str(tok)) == "abc123"
    tok.write_text("line one\nline two\n")
    assert read_token(str(tok)) is None
    tok.write_text("x" * 5000)
    assert read_token(str(tok)) is None
    if os.name == "posix":
        tok.write_text("abc123")
        tok.chmod(0o644)
        assert read_token(str(tok)) is None
