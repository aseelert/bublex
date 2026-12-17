"""Sponsorship: the signed token, the free note limit on every path that creates notes, the allowances of a
database (existing notes, starter notes), the refresh and what the API and MCP show.

The tests sign their tokens with a key pair made here and put its public half into ``sponsor.PUBLIC_KEYS``;
the real private key is never needed (and never in the repository)."""
import base64
import importlib.util
import json
import os
import re
import sys
import tempfile
import time
from pathlib import Path

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_sponsor.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

import app.api.mcp as mcp_api  # noqa: E402
from app import sponsor  # noqa: E402
from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.main import app  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]
_spec = importlib.util.spec_from_file_location("sign_token", ROOT / "scripts" / "sponsor" / "sign_token.py")
sign_token = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(sign_token)

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)
KEY = Ed25519PrivateKey.generate()
DAY = 86400
BASE = 0        # notes other test modules left in the shared test database (0 when this file runs alone)
OWN = {"account": None}


def token(plan="monthly", sub="octocat", days=None, now=None, key=KEY, kid="test"):
    return sign_token.sign(key, kid, sub, plan, days, now)


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    """A known public key, no stored token, none of this file's notes, and room for exactly three notes. The whole
    suite shares one database, so notes of other test files stay: they are counted in ``BASE``."""
    global BASE
    monkeypatch.delenv("BUBLEX_SPONSOR_TOKEN", raising=False)  # the suite runs as a sponsor (conftest.py); not here
    monkeypatch.setattr(sponsor, "PUBLIC_KEYS", {"test": sign_token.public_key_text(KEY)})
    path = sponsor.state_path()
    if path.exists():
        path.unlink()
    with engine.begin() as conn:
        if OWN["account"] is not None:
            conn.execute(text("DELETE FROM notes WHERE account_id = :id"), {"id": OWN["account"]})
        before = conn.execute(text("SELECT key, value FROM sponsor_state")).all()
        conn.execute(text("DELETE FROM sponsor_state"))
        BASE = sponsor.count_notes(conn)
    monkeypatch.setattr(sponsor, "FREE_NOTE_LIMIT", BASE + 3)
    yield
    if path.exists():
        path.unlink()
    with engine.begin() as conn:
        if OWN["account"] is not None:
            conn.execute(text("DELETE FROM notes WHERE account_id = :id"), {"id": OWN["account"]})
        conn.execute(text("DELETE FROM sponsor_state"))
        for key, value in before:
            conn.execute(text("INSERT INTO sponsor_state (key, value) VALUES (:k, :v)"), {"k": key, "v": value})


@pytest.fixture(scope="module")
def account_id():
    OWN["account"] = client.post("/api/accounts", json={"name": "Sponsor Test Acme Retail"}).json()["id"]
    return OWN["account"]


def add(account_id, title="Note"):
    return client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": "x"})


def mcp_call(name, arguments):
    response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}})
    assert response.status_code == 200, response.text
    return response.json()["result"]


# ---- token ----

def test_a_signed_token_is_read():
    grant = sponsor.parse_token(token("yearly", "alex-morgan", now=1_800_000_000))
    assert (grant.subject, grant.plan, grant.renew) == ("alex-morgan", "yearly", False)
    assert grant.expires_at == 1_800_000_000 + 365 * DAY
    assert sponsor.parse_token(token("lifetime")).expires_at is None
    assert sponsor.parse_token(token("monthly")).renew is True


def test_a_changed_token_is_refused():
    head, payload, signature = token("monthly").split(".")
    data = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    data["plan"] = "lifetime"
    data.pop("exp")
    forged = base64.urlsafe_b64encode(json.dumps(data, separators=(",", ":")).encode()).rstrip(b"=").decode()
    with pytest.raises(sponsor.InvalidToken, match="signature"):
        sponsor.parse_token(f"{head}.{forged}.{signature}")


def test_a_token_from_another_key_is_refused():
    other = Ed25519PrivateKey.generate()
    with pytest.raises(sponsor.InvalidToken, match="signature"):
        sponsor.parse_token(token(key=other))
    with pytest.raises(sponsor.InvalidToken, match="does not know"):
        sponsor.parse_token(token(key=other, kid="someone-else"))


@pytest.mark.parametrize("bad", ["", "abc", "a.b.c", "a.b", "..", "eyJhbGciOiJub25lIn0.e30.AAAA"])
def test_text_that_is_no_token_is_refused(bad):
    with pytest.raises(sponsor.InvalidToken):
        sponsor.parse_token(bad)


def test_an_unsigned_token_with_alg_none_is_refused():
    head = base64.urlsafe_b64encode(b'{"alg":"none","kid":"test"}').rstrip(b"=").decode()
    payload = token().split(".")[1]
    with pytest.raises(sponsor.InvalidToken):
        sponsor.parse_token(f"{head}.{payload}.AAAA")


def test_the_built_in_public_key_is_a_real_key_and_no_private_key_is_in_the_repository():
    source = (ROOT / "backend" / "app" / "sponsor.py").read_text(encoding="utf-8")
    block = source[source.index("PUBLIC_KEYS: Dict[str, str] = {"):]
    keys = re.findall(r'"[\w-]+":\s*"([\w-]+)"', block[:block.index("}")])
    assert keys
    for value in keys:
        assert len(base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))) == 32
    marker = "PRIVATE " + "KEY-----"
    for folder in (ROOT / "backend" / "app", ROOT / "scripts" / "sponsor"):
        for path in folder.rglob("*"):
            if path.is_file() and path.suffix in (".py", ".sh", ".pem", ".json", ".md", ".txt", ".key"):
                assert marker not in path.read_text(errors="ignore"), path


# ---- entitlement ----

def test_states_of_the_stored_token():
    now = time.time()
    assert sponsor.entitlement().state == "none"
    sponsor.save_token(token("monthly", now=now))
    assert sponsor.entitlement(now).state == "active" and sponsor.entitlement(now).unlimited
    after = now + 41 * DAY
    assert sponsor.entitlement(after).state == "expired" and not sponsor.entitlement(after).unlimited


def test_an_ended_token_is_not_stored():
    with pytest.raises(sponsor.InvalidToken, match="ended"):
        sponsor.save_token(token("monthly", now=time.time() - 60 * DAY))
    assert sponsor.entitlement().state == "none"


def test_a_broken_stored_token_counts_as_no_sponsorship():
    sponsor._write_file({"token": "not.a.token"})
    current = sponsor.entitlement()
    assert current.state == "invalid" and not current.unlimited and current.problem


def test_grace_only_while_the_token_page_cannot_be_reached(monkeypatch):
    now = time.time()
    monkeypatch.setenv("BUBLEX_SPONSOR_URL", "https://sponsor.example.com")
    sponsor.save_token(token("monthly", now=now))
    ended = now + 41 * DAY

    monkeypatch.setattr(sponsor, "_fetch_fresh_token", lambda url, tok: ("unreachable", None))
    assert sponsor.refresh_if_due(now=ended)["result"] == "unreachable"
    assert sponsor.entitlement(ended).state == "grace" and sponsor.entitlement(ended).unlimited
    assert sponsor.entitlement(ended + 14 * DAY).state == "expired"

    monkeypatch.setattr(sponsor, "_fetch_fresh_token", lambda url, tok: ("denied", None))
    assert sponsor.refresh_if_due(force=True, now=ended)["result"] == "denied"
    assert sponsor.entitlement(ended).state == "expired"


def test_a_yearly_token_gets_no_grace():
    now = time.time()
    sponsor.save_token(token("yearly", now=now))
    sponsor._write_file({**sponsor._read_file(), "refresh": {"at": int(now), "result": "unreachable"}})
    assert sponsor.entitlement(now + 366 * DAY).state == "expired"


# ---- refresh ----

def test_refresh_replaces_the_token_and_sends_only_the_token(monkeypatch):
    now = time.time()
    monkeypatch.setenv("BUBLEX_SPONSOR_URL", "https://sponsor.example.com/")
    old = token("monthly", now=now - 30 * DAY)
    sponsor.save_token(old, now=now - 30 * DAY)
    fresh = token("monthly", now=now)
    seen = []

    def fake(url, tok):
        seen.append((url, tok))
        return "ok", fresh

    monkeypatch.setattr(sponsor, "_fetch_fresh_token", fake)
    assert sponsor.refresh_if_due(now=now) == {"attempted": True, "result": "ok"}
    assert seen == [("https://sponsor.example.com", old)]
    assert sponsor._read_file()["token"] == fresh
    assert sponsor.refresh_if_due(now=now)["attempted"] is False  # plenty of days left again


def test_refresh_is_not_tried_without_a_page_when_switched_off_or_for_a_token_that_is_not_renewed(monkeypatch):
    now = time.time()

    def never(url, tok):
        raise AssertionError("no outside call expected")

    monkeypatch.setattr(sponsor, "_fetch_fresh_token", never)
    sponsor.save_token(token("monthly", now=now - 30 * DAY), now=now - 30 * DAY)
    assert sponsor.refresh_if_due(now=now)["reason"] == "no token page is configured"
    monkeypatch.setenv("BUBLEX_SPONSOR_URL", "https://sponsor.example.com")
    sponsor.set_auto_refresh(False)
    assert sponsor.refresh_if_due(now=now)["reason"] == "automatic refresh is switched off"
    sponsor.set_auto_refresh(True)
    sponsor.save_token(token("yearly", now=now - 360 * DAY), now=now - 360 * DAY)
    assert sponsor.refresh_if_due(now=now)["reason"] == "this token is not renewed"


def test_a_fresh_token_for_someone_else_is_not_accepted(monkeypatch):
    now = time.time()
    monkeypatch.setenv("BUBLEX_SPONSOR_URL", "https://sponsor.example.com")
    old = token("monthly", sub="octocat", now=now - 30 * DAY)
    sponsor.save_token(old, now=now - 30 * DAY)
    monkeypatch.setattr(sponsor, "_fetch_fresh_token", lambda url, tok: ("ok", token("lifetime", sub="someone-else")))
    assert sponsor.refresh_if_due(now=now)["result"] == "unreachable"
    assert sponsor._read_file()["token"] == old


def test_the_token_page_is_one_fixed_https_address_and_the_test_suite_never_calls_it(monkeypatch):
    source = (Path(sponsor.__file__)).read_text(encoding="utf-8")
    assert re.findall(r'^DEFAULT_SPONSOR_URL = "([^"]*)"', source, re.M) == ["https://sponsor.bublex.workers.dev"]
    assert sponsor.DEFAULT_SPONSOR_URL == "" and sponsor.sponsor_url() == ""  # conftest.py switches it off for the suite
    # without a stored renewable token nothing is asked, whatever the address
    monkeypatch.setattr(sponsor, "DEFAULT_SPONSOR_URL", "https://sponsor.bublex.workers.dev")
    monkeypatch.setattr(sponsor, "_fetch_fresh_token", lambda url, tok: (_ for _ in ()).throw(AssertionError("must not be called")))
    assert sponsor.refresh_if_due()["attempted"] is False
    sponsor.save_token(token("lifetime"))
    assert sponsor.refresh_if_due(force=True)["attempted"] is False  # a lifetime token is never renewed


# ---- the limit ----

def test_the_free_limit_blocks_the_next_note_and_nothing_else(account_id):
    ids = [add(account_id, f"Note {i}").json()["id"] for i in range(3)]
    blocked = add(account_id, "One too many")
    assert blocked.status_code == 402, blocked.text
    body = blocked.json()
    assert body["error"] == "note_limit" and body["count"] == BASE + 3 and body["limit"] == BASE + 3
    assert "Sponsorship" in body["detail"]
    with engine.connect() as conn:
        assert sponsor.count_notes(conn) == BASE + 3

    # reading, editing and archiving keep working at the limit
    assert client.get(f"/api/notes/{ids[0]}").status_code == 200
    assert client.put(f"/api/notes/{ids[0]}", json={"title": "Edited"}).status_code == 200


def test_archived_notes_count_and_deleting_frees_room(account_id):
    ids = [add(account_id, f"Note {i}").json()["id"] for i in range(3)]
    with engine.begin() as conn:
        conn.execute(text("UPDATE notes SET is_archived = 1 WHERE id = :id"), {"id": ids[0]})
    assert add(account_id).status_code == 402
    assert client.delete(f"/api/notes/{ids[1]}").status_code in (200, 204)
    assert add(account_id).status_code == 201


def test_mcp_cannot_get_past_the_limit(account_id):
    for i in range(3):
        assert not mcp_call("bublex_create_note", {"account_id": account_id, "title": f"From an assistant {i}"}).get("isError")
    result = mcp_call("bublex_create_note", {"account_id": account_id, "title": "One too many"})
    assert result["isError"] is True and result["structuredContent"]["error"] == "note_limit"
    with engine.connect() as conn:
        assert sponsor.count_notes(conn) == BASE + 3


def test_a_direct_database_session_is_checked_too(account_id):
    from app.models import Note

    db = SessionLocal()
    try:
        db.add_all([Note(account_id=account_id, title=f"Batch {i}") for i in range(4)])
        with pytest.raises(sponsor.NoteLimitReached) as caught:
            db.commit()
        assert caught.value.adding == 4 and caught.value.limit == BASE + 3
        db.rollback()
    finally:
        db.close()
    with engine.connect() as conn:
        assert sponsor.count_notes(conn) == BASE


def test_a_sponsor_token_lifts_the_limit_and_removing_it_brings_it_back(account_id):
    for i in range(3):
        add(account_id, f"Note {i}")
    assert add(account_id).status_code == 402
    stored = client.put("/api/sponsor/token", json={"token": token("lifetime", "alex-morgan")})
    assert stored.status_code == 200, stored.text
    assert stored.json()["unlimited"] is True and stored.json()["licensed_to"] == "alex-morgan" and stored.json()["note_limit"] is None
    assert add(account_id).status_code == 201 and add(account_id).status_code == 201
    assert client.delete("/api/sponsor/token").json()["state"] == "none"
    assert add(account_id).status_code == 402  # five notes stay, no new one


def test_an_ended_token_means_the_free_limit_again(account_id, monkeypatch):
    now = time.time()
    sponsor.save_token(token("yearly", now=now - 364 * DAY), now=now - 364 * DAY)
    for i in range(4):
        assert add(account_id, f"Note {i}").status_code == 201
    monkeypatch.setattr(time, "time", lambda: now + 2 * DAY)
    assert add(account_id).status_code == 402
    assert client.get("/api/sponsor").json()["state"] == "expired"


def test_existing_notes_and_starter_notes_set_the_limit(account_id):
    with engine.begin() as conn:
        sponsor.set_allowance(conn, sponsor.GRANDFATHERED, BASE + 5)
        assert sponsor.free_limit(conn) == BASE + 5      # a database that had 5 more notes than the free limit keeps them
        sponsor.set_allowance(conn, sponsor.STARTER, 4)
        assert sponsor.free_limit(conn) == BASE + 7      # the free limit + 4 starter notes
        sponsor.set_allowance(conn, sponsor.GRANDFATHERED, 2)
        assert sponsor.free_limit(conn) == BASE + 7
    for i in range(7):
        assert add(account_id, f"Note {i}").status_code == 201
    assert add(account_id).status_code == 402


def test_the_notes_of_a_loaded_starter_database_are_not_counted(account_id):
    from app.api.starter import _mark_starter_notes

    sponsor.save_token(token("lifetime"))
    for i in range(6):  # the example data: more notes than the free limit
        assert add(account_id, f"Example {i}").status_code == 201
    sponsor.remove_token()
    with engine.begin() as conn:
        sponsor.set_allowance(conn, sponsor.GRANDFATHERED, BASE + 6)  # what migration 0039 records for an older template
    _mark_starter_notes(engine)
    with engine.connect() as conn:
        assert sponsor.allowances(conn) == {sponsor.GRANDFATHERED: 0, sponsor.STARTER: BASE + 6}
    sponsor.FREE_NOTE_LIMIT = 3  # every note that was there is starter data now (the fixture puts the limit back)
    for i in range(3):
        assert add(account_id, f"Mine {i}").status_code == 201
    assert add(account_id).status_code == 402


def test_the_real_free_limit_is_150():
    source = (ROOT / "backend" / "app" / "sponsor.py").read_text(encoding="utf-8")
    assert re.search(r"^FREE_NOTE_LIMIT = 150$", source, re.M)


# ---- migration 0039 ----

def _old_database(notes):
    path = os.path.join(tempfile.mkdtemp(prefix="bublex_sponsor_mig_"), "notes.db")
    old = create_engine(f"sqlite:///{path}")
    with old.begin() as conn:
        conn.execute(text("CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT, is_archived INTEGER DEFAULT 0)"))
        for i in range(notes):
            conn.execute(text("INSERT INTO notes (title, is_archived) VALUES (:t, :a)"), {"t": f"n{i}", "a": i % 2})
    return old


def test_the_migration_records_the_notes_an_existing_database_has():
    from app.migrations.scripts import m0039_sponsor_state

    old = _old_database(7)
    with old.begin() as conn:
        m0039_sponsor_state.up(conn)
        assert sponsor.allowances(conn) == {sponsor.GRANDFATHERED: 7, sponsor.STARTER: 0}
        assert sponsor.free_limit(conn) == max(7, sponsor.FREE_NOTE_LIMIT)
        conn.execute(text("INSERT INTO notes (title) VALUES ('later')"))
        m0039_sponsor_state.up(conn)  # again: the number is not overwritten
        assert sponsor.allowances(conn)[sponsor.GRANDFATHERED] == 7


def test_a_fresh_install_records_zero_and_gets_the_free_limit():
    from app.migrations.scripts import m0039_sponsor_state

    old = _old_database(0)
    with old.begin() as conn:
        m0039_sponsor_state.up(conn)
        assert sponsor.allowances(conn)[sponsor.GRANDFATHERED] == 0 and sponsor.free_limit(conn) == sponsor.FREE_NOTE_LIMIT


def test_a_database_without_the_table_falls_back_to_the_free_limit():
    with _old_database(9).connect() as conn:
        assert sponsor.free_limit(conn) == sponsor.FREE_NOTE_LIMIT


# ---- API and MCP ----

def test_status_never_contains_the_token(account_id):
    secret = token("friend", "priya-nair")
    client.put("/api/sponsor/token", json={"token": secret})
    status = client.get("/api/sponsor").json()
    assert status["plan"] == "friend" and status["plan_label"] == "Friend of the project" and status["renews"] is True
    assert status["note_count"] == BASE and status["free_limit"] == BASE + 3 and status["remaining"] is None
    tool = mcp_call("bublex_get_sponsorship", {})
    for text_ in (json.dumps(status), json.dumps(tool)):
        assert secret not in text_ and secret.split(".")[2] not in text_
    assert tool["structuredContent"]["licensed_to"] == "priya-nair"


def test_free_status_counts_down(account_id):
    add(account_id)
    status = client.get("/api/sponsor").json()
    assert (status["state"], status["note_count"], status["note_limit"], status["remaining"], status["limit_reached"]) == ("none", BASE + 1, BASE + 3, 2, False)


def test_a_bad_token_is_refused_with_a_reason_and_changes_nothing():
    good = token("yearly")
    client.put("/api/sponsor/token", json={"token": good})
    bad = client.put("/api/sponsor/token", json={"token": good[:-4] + "AAAA"})
    assert bad.status_code == 400 and "signature" in bad.json()["detail"]
    assert sponsor._read_file()["token"] == good


def test_a_token_from_the_environment_cannot_be_changed_in_the_app(monkeypatch):
    monkeypatch.setenv("BUBLEX_SPONSOR_TOKEN", token("lifetime"))
    assert client.get("/api/sponsor").json()["token_source"] == "env"
    assert client.put("/api/sponsor/token", json={"token": token("yearly")}).status_code == 409


def test_the_token_file_lives_in_the_settings_folder_and_survives_a_restart(monkeypatch, tmp_path):
    """Docker: the image points the settings folder at the data volume (BUBLEX_STATE_DIR=/data/config), so the token
    must be stored there and nowhere else, and it must still be there when the process starts again."""
    from app import branding
    settings = tmp_path / "data" / "config"
    monkeypatch.delenv("BUBLEX_SPONSOR_FILE", raising=False)   # the test suite's own redirect
    monkeypatch.delenv("SYNAPTIK_SPONSOR_FILE", raising=False)
    monkeypatch.setattr(branding, "config_dir", lambda: settings)
    assert sponsor.state_path() == settings / "sponsor.json"
    assert client.put("/api/sponsor/token", json={"token": token("lifetime")}).status_code == 200
    assert sorted(p.name for p in settings.iterdir()) == ["sponsor.json"]          # no temp file left behind
    assert (settings / "sponsor.json").stat().st_mode & 0o777 == 0o600
    # a new process has nothing in memory: it reads the file again
    fresh = importlib.util.spec_from_file_location("sponsor_fresh", Path(sponsor.__file__))
    again = importlib.util.module_from_spec(fresh)
    fresh.loader.exec_module(again)
    again.PUBLIC_KEYS = sponsor.PUBLIC_KEYS
    found = again.entitlement()
    assert found.state == "active" and found.grant.plan == "lifetime" and found.source == "file"
    # the automatic refresh switch is kept in the same file
    client.put("/api/sponsor/settings", json={"auto_refresh": False})
    assert again.auto_refresh_enabled() is False
    assert not list(tmp_path.rglob(".sponsor-*"))


def test_refresh_now_needs_a_token_page():
    assert client.post("/api/sponsor/refresh").status_code == 409


def test_no_tool_sets_or_removes_the_token():
    names = {t["name"] for t in mcp_api.TOOLS}
    assert "bublex_get_sponsorship" in names
    assert not [n for n in names if "sponsor" in n and n != "bublex_get_sponsorship"]


# ---- guard: the one check must see every insert ----

def test_no_code_inserts_notes_around_the_check():
    """Notes are inserted through the ORM only, so the before-flush check sees them. Raw SQL or bulk inserts into
    ``notes`` would go around the free note limit: use the model, or extend ``app/sponsor.py``."""
    pattern = re.compile(r"INSERT\s+(OR\s+\w+\s+)?INTO\s+notes\b|bulk_insert_mappings|bulk_save_objects|Note(Model)?\.__table__\.insert|insert\(Note(Model)?\)", re.I)
    offenders = []
    for path in (ROOT / "backend" / "app").rglob("*.py"):
        if "tests" in path.parts:
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if pattern.search(line):
                offenders.append(f"{path.relative_to(ROOT)}:{number}")
    assert not offenders, offenders


def test_the_check_is_registered_on_the_session():
    from sqlalchemy import event
    from sqlalchemy.orm import Session

    from app.models import note as note_model

    assert event.contains(Session, "before_flush", note_model._free_note_limit)
