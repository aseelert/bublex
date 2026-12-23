"""Today digest / notifications (BL-009, BL-033): rules, keys, dismiss / snooze / restore, flag, MCP, migration."""
import os
import sys
import tempfile
from datetime import date, datetime, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_notifications.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.api import notes as notes_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.migrations.scripts import m0022_notification_state as m0022  # noqa: E402
from app.models.notification_state import NotificationState  # noqa: E402
from app.services import notifications as svc  # noqa: E402

init_db()
client = TestClient(app)

TODAY = date.today()
NOW = datetime.utcnow().replace(microsecond=0)


def _iso(days_from_today):
    return (TODAY + timedelta(days=days_from_today)).isoformat()


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _activity(account_id, title, due=None, **extra):
    body = {"account_id": account_id, "title": title, **extra}
    if due is not None:
        body["due_date"] = _iso(due)
    response = client.post("/api/action-items", json=body)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _note(account_id, title="A note", sensitive=False):
    response = client.post(f"/api/accounts/{account_id}/notes", json={"account_id": account_id, "title": title, "content": "secret body text", "is_sensitive": sensitive})
    assert response.status_code in (200, 201), response.text
    return response.json()["id"]


def _sql(statement, **params):
    db = SessionLocal()
    try:
        db.execute(text(statement), params)
        db.commit()
    finally:
        db.close()


def _age_notes(account_id, days):
    stamp = (NOW - timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")
    _sql("UPDATE notes SET created_at = :s, updated_at = :s WHERE account_id = :a", s=stamp, a=account_id)


def _feed(**params):
    response = client.get("/api/notifications", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def _rows(kind=None, **params):
    rows = _feed(**params)["notifications"]
    return [r for r in rows if kind is None or r["kind"] == kind]


def _by_title(title, **params):
    return [r for r in _feed(status="all", **params)["notifications"] if r["title"] == title]


@pytest.fixture(autouse=True)
def _no_background_indexing(monkeypatch):
    """Notes saved here must not be queued for embedding (that would change embedding_status behind the tests)."""
    monkeypatch.setattr(notes_api, "_upsert_note_embedding", lambda *args, **kwargs: None)
    monkeypatch.setattr(notes_api, "schedule_note_embedding", lambda *args, **kwargs: False)
    monkeypatch.setattr(mcp_api, "_refresh_embedding", lambda *args, **kwargs: False)


@pytest.fixture(autouse=True)
def clean_state():
    db = SessionLocal()
    try:
        db.query(NotificationState).delete()
        db.commit()
    finally:
        db.close()
    client.put("/api/activity-settings", json={"stale_account_days": 30, "stale_opportunity_days": 14, "due_soon_days": 7})
    client.put("/api/admin/features/today_digest", json={"enabled": True})
    yield


# --------------------------------------------------------------------------- activities


def test_activity_buckets_keys_and_exclusions():
    acc = _account("Acme Buckets")
    overdue = _activity(acc, "Overdue one", -3)
    today = _activity(acc, "Today one", 0)
    soon = _activity(acc, "Soon one", 5)
    _activity(acc, "Far one", 20)
    _activity(acc, "No date")
    done = _activity(acc, "Done and overdue", -9)
    client.put(f"/api/action-items/{done}", json={"status": "completed"})
    archived = _activity(acc, "Archived overdue", -4)
    client.put(f"/api/action-items/{archived}/archive")

    rows = {r["title"]: r for r in _rows(account_id=acc)}
    assert set(rows) == {"Overdue one", "Today one", "Soon one"}
    assert rows["Overdue one"]["kind"] == "activity_overdue" and rows["Overdue one"]["severity"] == "error"
    assert rows["Overdue one"]["key"] == f"activity:{overdue}:overdue:{_iso(-3)}"
    assert rows["Overdue one"]["days"] == -3 and "overdue by 3 days" in rows["Overdue one"]["subtitle"]
    assert rows["Overdue one"]["can_complete"] is True and rows["Overdue one"]["entity_type"] == "activity"
    assert rows["Today one"]["key"] == f"activity:{today}:due_today:{_iso(0)}" and rows["Today one"]["severity"] == "warning"
    assert rows["Soon one"]["key"] == f"activity:{soon}:due_soon:{_iso(5)}" and rows["Soon one"]["severity"] == "info"
    # worst first: overdue, then due today, then due soon
    assert [r["kind"] for r in _rows(account_id=acc)] == ["activity_overdue", "activity_due_today", "activity_due_soon"]


def test_due_soon_days_is_configurable():
    acc = _account("Acme Window")
    _activity(acc, "In four days", 4)
    assert len(_rows("activity_due_soon", account_id=acc)) == 1
    client.put("/api/activity-settings", json={"due_soon_days": 2})
    assert _rows("activity_due_soon", account_id=acc) == []
    assert _feed()["thresholds"]["due_soon_days"] == 2


# --------------------------------------------------------------------------- stale accounts


def test_stale_accounts_skip_default_empty_and_fresh_accounts():
    stale = _account("Stale Corp")
    _note(stale)
    _age_notes(stale, 45)
    fresh = _account("Fresh Corp")
    _note(fresh)
    _account("Empty Corp")  # no notes at all
    general = client.post("/api/action-items", json={"title": "Order badges"}).json()["account_id"]  # "General Activities"
    _note(general)
    _age_notes(general, 200)
    archived_only = _account("Archived Only Corp")
    note_id = _note(archived_only)
    assert client.put(f"/api/notes/{note_id}/archive").status_code == 200
    _age_notes(archived_only, 90)

    rows = {r["title"]: r for r in _rows("account_stale")}
    assert "Stale Corp" in rows
    assert not {"Fresh Corp", "Empty Corp", "General Activities", "Archived Only Corp"} & set(rows)
    row = rows["Stale Corp"]
    assert row["severity"] == "warning" and row["entity_type"] == "account" and row["entity_id"] == stale
    assert row["days"] in (45, 46) and row["key"].startswith(f"account:{stale}:stale:")
    assert "No activity for" in row["subtitle"]

    # the threshold decides; a new note changes the state and the key
    client.put("/api/activity-settings", json={"stale_account_days": 60})
    assert not _by_title("Stale Corp") or _by_title("Stale Corp")[0]["kind"] != "account_stale"
    assert _rows("account_stale", account_id=stale) == []


def test_new_note_gives_a_stale_account_a_new_key():
    acc = _account("Cycle Corp")
    _note(acc)
    _age_notes(acc, 50)
    old_key = _rows("account_stale", account_id=acc)[0]["key"]
    client.post("/api/notifications/dismiss", json={"keys": [old_key]})
    assert _rows("account_stale", account_id=acc) == []
    _age_notes(acc, 40)  # an older newest note: stale again, but a different last-note date
    new = _rows("account_stale", account_id=acc)
    assert len(new) == 1 and new[0]["key"] != old_key


def test_quiet_accounts_use_the_health_recency_rule_cadence_and_snooze():
    # the meeting date (due_date) and a real edit (updated_at) both count; a bulk edit of many notes does not
    acc = _account("Meeting Date Corp")
    _note(acc)
    _age_notes(acc, 50)
    row = _rows("account_stale", account_id=acc)
    assert len(row) == 1 and row[0]["days"] in (50, 51)
    # an odd minute an hour ago, so rows other test modules create "now" never make it look like a bulk change
    edited = (NOW - timedelta(hours=1, minutes=7)).strftime("%Y-%m-%d %H:%M:%S")
    _sql("UPDATE notes SET updated_at = :s WHERE account_id = :a", s=edited, a=acc)
    assert _rows("account_stale", account_id=acc) == []  # edited recently: not quiet
    _age_notes(acc, 50)
    _sql("UPDATE notes SET due_date = :d WHERE account_id = :a", d=_iso(-3), a=acc)  # a recent meeting: not quiet
    assert _rows("account_stale", account_id=acc) == []
    _sql("UPDATE notes SET due_date = :d WHERE account_id = :a", d=_iso(-50), a=acc)
    assert len(_rows("account_stale", account_id=acc)) == 1

    # cadence replaces stale_account_days
    assert client.put(f"/api/accounts/{acc}/health-settings", json={"cadence_days": 90}).status_code == 200
    assert _rows("account_stale", account_id=acc) == []
    assert client.put(f"/api/accounts/{acc}/health-settings", json={"cadence_days": 30}).status_code == 200
    assert len(_rows("account_stale", account_id=acc)) == 1

    # snooze hides the entry until the date; the health payload agrees
    assert client.put(f"/api/accounts/{acc}/health-settings", json={"snooze_until": _iso(7)}).status_code == 200
    assert _rows("account_stale", account_id=acc) == []
    assert client.get("/api/accounts/health", params={"account_ids": acc}).json()[str(acc)]["level"] == "snoozed"
    _sql("UPDATE accounts SET health_snooze_until = :d WHERE id = :a", d=_iso(-1), a=acc)  # snooze ran out
    assert len(_rows("account_stale", account_id=acc)) == 1


# --------------------------------------------------------------------------- stale opportunities


def _opportunity(account_id, title, **extra):
    response = client.post("/api/opportunities", json={"account_id": account_id, "title": title, "link": f"https://example.com/{title.replace(' ', '-')}", **extra})
    assert response.status_code in (200, 201), response.text
    return response.json()["id"]


def test_stale_opportunities_follow_the_pipeline_rule():
    acc = _account("Deal Corp")
    old = _opportunity(acc, "Old deal", stage="negotiate", amount=25000, currency="EUR", last_checked=_iso(-30))
    never = _opportunity(acc, "Never checked", stage="qualify")
    _opportunity(acc, "Fresh deal", stage="design", last_checked=_iso(-2))
    _opportunity(acc, "Closed deal", stage="closed", outcome="won", last_checked=_iso(-90))
    _opportunity(acc, "Plain link")  # no stage: not part of the pipeline
    archived = _opportunity(acc, "Archived deal", stage="engage")
    client.post(f"/api/opportunities/{archived}/archive")

    rows = {r["title"]: r for r in _rows("opportunity_stale", account_id=acc)}
    assert set(rows) == {"Old deal", "Never checked"}
    assert rows["Old deal"]["key"] == f"opportunity:{old}:stale:{_iso(-30)}" and rows["Old deal"]["days"] == 30
    assert "negotiate" in rows["Old deal"]["subtitle"] and "EUR 25,000" in rows["Old deal"]["subtitle"]
    assert rows["Never checked"]["key"] == f"opportunity:{never}:stale:never" and rows["Never checked"]["days"] is None
    assert rows["Never checked"]["entity_type"] == "opportunity"
    # never-checked entries lead the list
    assert _rows("opportunity_stale", account_id=acc)[0]["title"] == "Never checked"

    # "mark checked" clears it: the stale condition is gone
    client.post(f"/api/opportunities/{old}/checked")
    assert "Old deal" not in {r["title"] for r in _rows("opportunity_stale", account_id=acc)}
    client.put("/api/activity-settings", json={"stale_opportunity_days": 365})
    assert [r["title"] for r in _rows("opportunity_stale", account_id=acc)] == ["Never checked"]


# --------------------------------------------------------------------------- search index


def test_failed_index_notes_show_title_only_for_sensitive_notes():
    acc = _account("Index Corp")
    plain = _note(acc, "Plain failing note")
    secret = _note(acc, "Secret failing note", sensitive=True)
    _sql("UPDATE notes SET embedding_status = 'failed', embedding_error = 'Ollama said: connection refused' WHERE id = :a", a=plain)
    _sql("UPDATE notes SET embedding_status = 'failed', embedding_error = 'Ollama said: secret body text' WHERE id = :b", b=secret)

    rows = {r["title"]: r for r in _rows("index_failed", account_id=acc)}
    assert set(rows) == {"Plain failing note", "Secret failing note"}
    assert rows["Plain failing note"]["key"] == f"note:{plain}:index_failed" and "Ollama said" in rows["Plain failing note"]["subtitle"]
    assert "Ollama said" not in rows["Secret failing note"]["subtitle"]
    assert "secret body text" not in str(_feed(status="all"))  # neither the error nor the (never loaded) content
    assert rows["Plain failing note"]["severity"] == "error" and rows["Plain failing note"]["entity_type"] == "note"
    _sql("UPDATE notes SET embedding_status = NULL, embedding_error = NULL WHERE id IN (:a, :b)", a=plain, b=secret)


def test_pending_index_is_reported_only_when_nothing_is_queued(monkeypatch):
    # the worker of this test is idle whatever earlier test modules left in the shared queue (a note that failed to
    # embed waits there for its retry, and the row is only reported when nothing is queued)
    from app.services.embedding_queue import embedding_queue

    monkeypatch.setattr(embedding_queue, "stats", lambda: {"worker_running": False, "queued": 0, "retrying": 0, "active_note_id": None})
    acc = _account("Pending Corp")
    note = _note(acc, "Waiting note")
    _sql("UPDATE notes SET embedding_status = 'pending' WHERE id = :i", i=note)
    rows = _rows("index_pending")
    assert len(rows) == 1 and rows[0]["key"] == f"index:pending:{TODAY.isoformat()}" and rows[0]["entity_type"] == "index"
    _sql("UPDATE notes SET embedding_status = NULL WHERE id = :i", i=note)
    assert _rows("index_pending") == []


# --------------------------------------------------------------------------- auto-archive and new notes


def test_auto_archive_today_and_new_notes_are_info_only():
    acc = _account("Info Corp")
    _note(acc, "Brand new note")
    assert _rows("new_notes") == []  # off by default
    new = _rows("new_notes", include_new_notes="true")
    assert len(new) == 1 and new[0]["severity"] == "info" and new[0]["days"] >= 1

    stamp = NOW.strftime("%Y-%m-%d %H:%M:%S")
    client.get("/api/activity-settings")  # makes sure the singleton row exists
    _sql("UPDATE activity_settings SET last_auto_archive_at = :s, last_auto_archive_count = 4", s=stamp)
    rows = _rows("auto_archived")
    assert len(rows) == 1 and rows[0]["days"] == 4 and rows[0]["entity_type"] == "activities" and rows[0]["severity"] == "info"
    _sql("UPDATE activity_settings SET last_auto_archive_at = :s", s=(NOW - timedelta(days=2)).strftime("%Y-%m-%d %H:%M:%S"))
    assert _rows("auto_archived") == []
    # info rows never count as "attention"
    assert _feed(include_new_notes="true")["counts"]["attention"] == _feed()["counts"]["attention"]


# --------------------------------------------------------------------------- dismiss, snooze, restore


def test_dismiss_persists_and_a_state_change_creates_a_new_key():
    acc = _account("Dismiss Corp")
    item = _activity(acc, "Dismiss me", -2)
    key = _rows(account_id=acc)[0]["key"]

    result = client.post("/api/notifications/dismiss", json={"keys": [key]}).json()
    assert result == {"dismissed": 1, "keys": [key]}
    assert _rows(account_id=acc) == []
    assert _by_title("Dismiss me")[0]["state"] == "dismissed"
    assert _feed()["counts"]["dismissed"] >= 1
    assert [r["key"] for r in _rows(status="dismissed", account_id=acc)] == [key]

    # still dismissed on the next request (it lives in the database, not in the browser)
    assert _rows(account_id=acc) == []

    # a new due date is a genuinely new notification
    client.put(f"/api/action-items/{item}", json={"due_date": _iso(-1)})
    again = _rows(account_id=acc)
    assert len(again) == 1 and again[0]["key"] != key

    # restore undoes a dismissal
    client.post("/api/notifications/dismiss", json={"keys": [again[0]["key"]]})
    assert client.post("/api/notifications/restore", json={"keys": [again[0]["key"]]}).json()["restored"] == 1
    assert len(_rows(account_id=acc)) == 1


def test_snooze_hides_until_the_time_is_up():
    acc = _account("Snooze Corp")
    _activity(acc, "Snooze me", -1)
    key = _rows(account_id=acc)[0]["key"]
    db = SessionLocal()
    try:
        result = svc.snooze(db, [key], 7, now=NOW)
        assert result["snoozed_until"] == (NOW + timedelta(days=7)).strftime("%Y-%m-%dT%H:%M:%S")
        hidden = svc.build_feed(db, account_id=acc, now=NOW + timedelta(days=6))
        assert hidden["notifications"] == [] and hidden["counts"]["snoozed"] == 1
        shown = svc.build_feed(db, status="snoozed", account_id=acc, now=NOW + timedelta(days=6))["notifications"]
        assert shown[0]["state"] == "snoozed" and shown[0]["snoozed_until"] == result["snoozed_until"]
        back = svc.build_feed(db, account_id=acc, now=NOW + timedelta(days=8))
        assert [r["key"] for r in back["notifications"]] == [key]
    finally:
        db.close()
    assert client.post("/api/notifications/snooze", json={"keys": [key], "days": 1}).json()["snoozed"] == 1
    assert _rows(account_id=acc) == []


def test_dismiss_all_respects_kind_and_returns_keys_for_undo():
    acc = _account("All Corp")
    _activity(acc, "All overdue", -2)
    _activity(acc, "All soon", 3)
    result = client.post("/api/notifications/dismiss", json={"all": True, "kinds": ["activity_due_soon"], "account_id": acc}).json()
    assert result["dismissed"] == 1
    assert [r["title"] for r in _rows(account_id=acc)] == ["All overdue"]
    result = client.post("/api/notifications/dismiss", json={"all": True, "account_id": acc}).json()
    assert result["dismissed"] == 1 and _rows(account_id=acc) == []
    client.post("/api/notifications/restore", json={"keys": result["keys"]})
    assert len(_rows(account_id=acc)) == 1


def test_old_dismissals_are_pruned_after_90_days():
    db = SessionLocal()
    try:
        svc.dismiss(db, ["activity:999:overdue:2026-01-01"], now=NOW - timedelta(days=91))
        assert db.query(NotificationState).filter(NotificationState.key == "activity:999:overdue:2026-01-01").count() == 1
        svc.dismiss(db, ["activity:998:overdue:2026-01-01"], now=NOW - timedelta(days=10))
        assert db.query(NotificationState).filter(NotificationState.key == "activity:998:overdue:2026-01-01").count() == 1
        assert db.query(NotificationState).filter(NotificationState.key == "activity:999:overdue:2026-01-01").count() == 1  # 91 days old only relative to NOW
        svc.dismiss(db, ["activity:996:overdue:2026-01-01"], now=NOW)  # pruning runs on every dismiss / snooze
        assert db.query(NotificationState).filter(NotificationState.key == "activity:999:overdue:2026-01-01").count() == 0
        assert db.query(NotificationState).filter(NotificationState.key == "activity:998:overdue:2026-01-01").count() == 1
        svc.dismiss(db, ["activity:997:overdue:2026-01-01"], now=NOW - timedelta(days=91))
        svc.build_feed(db, now=NOW)
        assert db.query(NotificationState).filter(NotificationState.key == "activity:997:overdue:2026-01-01").count() == 0
    finally:
        db.close()


def test_reading_the_feed_takes_no_write_lock():
    """The digest is read on every page; with nothing to prune it must not hold SQLite's write lock (a DELETE that
    matches no row takes it, and without a commit the session kept it for the rest of the request)."""
    import sqlite3

    db = SessionLocal()
    try:
        db.query(NotificationState).filter(NotificationState.dismissed_at < NOW - timedelta(days=svc.PRUNE_AFTER_DAYS)).delete(synchronize_session=False)
        db.commit()
        assert svc.prune_old_states(db, NOW) == 0
        svc.build_feed(db, now=NOW, today=TODAY)
        other = sqlite3.connect(db.get_bind().url.database, timeout=0, isolation_level=None)  # the file this run really uses
        try:
            other.execute("BEGIN IMMEDIATE")  # raises "database is locked" while the reading session holds the write lock
            other.execute("ROLLBACK")
        finally:
            other.close()
    finally:
        db.close()


def test_validation_and_flag():
    assert client.post("/api/notifications/dismiss", json={"keys": ["not a key!"]}).status_code == 422
    assert client.post("/api/notifications/dismiss", json={"keys": []}).status_code == 422
    assert client.post("/api/notifications/dismiss", json={}).status_code == 422
    assert client.post("/api/notifications/snooze", json={"keys": ["activity:1:overdue:x"], "days": 0}).status_code == 422
    assert client.get("/api/notifications", params={"status": "nope"}).status_code == 422
    assert client.get("/api/notifications", params={"kind": "nope"}).status_code == 422
    assert client.get("/api/notifications", params={"severity": "nope"}).status_code == 422
    assert client.put("/api/activity-settings", json={"stale_account_days": 3}).status_code == 422
    assert client.put("/api/activity-settings", json={"due_soon_days": 99}).status_code == 422

    client.put("/api/admin/features/today_digest", json={"enabled": False})
    assert client.get("/api/notifications").status_code == 403
    assert client.post("/api/notifications/dismiss", json={"keys": ["activity:1:overdue:x"]}).status_code == 403
    # switched off: the MCP tool is not listed and a call is refused
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_get_notifications", "arguments": {}}})
    assert r.json()["result"]["isError"] and "switched off" in r.json()["result"]["content"][0]["text"]
    listed = client.post("/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/list"}).json()["result"]["tools"]
    assert "bublex_get_notifications" not in {t["name"] for t in listed}


# --------------------------------------------------------------------------- MCP


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    body = r.json()
    assert "error" not in body, body
    return body["result"]["structuredContent"]


def test_mcp_tools_read_dismiss_snooze_restore():
    acc = _account("Mcp Corp")
    _activity(acc, "Mcp overdue", -5)
    sensitive = _note(acc, "Mcp secret title", sensitive=True)
    _sql("UPDATE notes SET embedding_status = 'failed', embedding_error = 'boom secret body text' WHERE id = :i", i=sensitive)

    feed = _mcp("bublex_get_notifications", {"account_id": acc})
    assert feed["enabled"] is True and {r["kind"] for r in feed["notifications"]} == {"activity_overdue", "index_failed"}
    assert set(feed["notifications"][0]) == {
        "key", "kind", "severity", "title", "subtitle", "entity_type", "entity_id", "account_id", "account_name",
        "date", "days", "state", "snoozed_until",
    }
    assert "secret body text" not in str(feed)
    only = _mcp("bublex_get_notifications", {"account_id": acc, "kind": ["index_failed"]})
    assert [r["kind"] for r in only["notifications"]] == ["index_failed"]

    overdue_key = next(r["key"] for r in feed["notifications"] if r["kind"] == "activity_overdue")
    assert _mcp("bublex_snooze_notification", {"keys": [overdue_key], "days": 7})["snoozed"] == 1
    assert _mcp("bublex_get_notifications", {"account_id": acc, "kind": ["activity_overdue"]})["notifications"] == []
    assert _mcp("bublex_get_notifications", {"account_id": acc, "status": "snoozed"})["notifications"][0]["state"] == "snoozed"
    assert _mcp("bublex_restore_notification", {"keys": [overdue_key]})["restored"] == 1
    assert _mcp("bublex_dismiss_notification", {"keys": [overdue_key]})["dismissed"] == 1
    assert _mcp("bublex_dismiss_notification", {"all": True, "account_id": acc})["dismissed"] == 1  # the failed note
    assert _mcp("bublex_get_notifications", {"account_id": acc})["notifications"] == []

    status = _mcp("bublex_update_auto_archive_settings", {"stale_account_days": 45, "stale_opportunity_days": 10, "due_soon_days": 3})
    assert (status["stale_account_days"], status["stale_opportunity_days"], status["due_soon_days"]) == (45, 10, 3)
    assert _mcp("bublex_get_auto_archive_status")["due_soon_days"] == 3
    assert _mcp("bublex_get_notifications", {"limit": 1})["thresholds"]["stale_account_days"] == 45
    _sql("UPDATE notes SET embedding_status = NULL, embedding_error = NULL WHERE id = :i", i=sensitive)


# --------------------------------------------------------------------------- migration


def test_migration_adds_table_and_columns_and_is_idempotent():
    engine = create_engine("sqlite://")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE activity_settings (id INTEGER PRIMARY KEY, auto_archive_enabled BOOLEAN NOT NULL DEFAULT 1)"))
        conn.execute(text("INSERT INTO activity_settings (id) VALUES (1)"))
        m0022.up(conn)
        m0022.up(conn)  # second run changes nothing
        columns = {row[1] for row in conn.execute(text("PRAGMA table_info(activity_settings)"))}
        assert {"stale_account_days", "stale_opportunity_days", "due_soon_days"} <= columns
        assert conn.execute(text("SELECT stale_account_days, stale_opportunity_days, due_soon_days FROM activity_settings")).one() == (30, 14, 7)
        assert {row[1] for row in conn.execute(text("PRAGMA table_info(notification_states)"))} == {"id", "key", "dismissed_at", "snooze_until"}
        conn.execute(text("INSERT INTO notification_states (key, dismissed_at) VALUES ('a:1:x', CURRENT_TIMESTAMP)"))
        with pytest.raises(Exception):
            conn.execute(text("INSERT INTO notification_states (key, dismissed_at) VALUES ('a:1:x', CURRENT_TIMESTAMP)"))


def test_snooze_until_undone_and_limits():
    """'Until I undo' is the longest snooze (3650 days); longer is refused; restore brings it back."""
    from app.services import notifications as svc
    db = SessionLocal()
    try:
        out = svc.snooze(db, ["account:999:stale:2026-01-01"], svc.UNTIL_UNDO_DAYS)
        assert out["snoozed"] == 1 and out["snoozed_until"][:4] >= "2036"
        try:
            svc.snooze(db, ["account:999:stale:2026-01-01"], svc.UNTIL_UNDO_DAYS + 1)
            raise AssertionError("expected a ValueError")
        except ValueError:
            pass
        assert svc.restore(db, ["account:999:stale:2026-01-01"])["restored"] == 1
    finally:
        db.close()


def test_mac_app_reads_every_field_it_needs_and_only_known_kinds():
    """The Mac app (macos-menu-app/HorizonNotesMenu/NotificationLogic.swift) decodes the feed rows itself: a
    missing field or a renamed kind would make it silent (#105)."""
    import re
    from pathlib import Path

    swift = (Path(__file__).resolve().parents[3] / "macos-menu-app" / "HorizonNotesMenu" / "NotificationLogic.swift").read_text()
    allowed = re.search(r"allowedKinds: Set<String> = \[(.*?)\]", swift, re.S).group(1)
    kinds = set(re.findall(r'"([a-z_]+)"', allowed))
    assert kinds and kinds <= set(svc.KINDS), kinds - set(svc.KINDS)
    account = _account("Bluefield Energy Mac app")
    _activity(account, "Send the offer", due=0)
    rows = client.get("/api/notifications?status=active&limit=200").json()["notifications"]
    row = next(r for r in rows if r["kind"] == "activity_due_today" and r["title"] == "Send the offer")
    for field in ("key", "kind", "severity", "title", "subtitle", "entity_type", "entity_id", "account_id", "state", "is_personal"):
        assert field in row, field
    assert isinstance(row["title"], str) and isinstance(row["key"], str) and row["state"] == "active"
