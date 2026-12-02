"""Personal accounts (migration 0030): a private space that cross-account views leave out unless include_private,
while an explicit account selection always works. Covers the REST views, Today, health, the preference and MCP."""
import os
import sys
import tempfile
from datetime import date, datetime, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_personal_accounts.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.api import notes as notes_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.notification_state import NotificationState  # noqa: E402

init_db()
client = TestClient(app)
TODAY = date.today()
NOW = datetime.utcnow().replace(microsecond=0)
_counter = [0]


def _uniq():
    _counter[0] += 1
    return f"{os.getpid()}-{_counter[0]}"


@pytest.fixture(autouse=True)
def _setup(monkeypatch):
    monkeypatch.setattr(notes_api, "_upsert_note_embedding", lambda *a, **k: None)
    monkeypatch.setattr(notes_api, "schedule_note_embedding", lambda *a, **k: False)
    monkeypatch.setattr(mcp_api, "_refresh_embedding", lambda *a, **k: False)
    db = SessionLocal()
    try:
        db.query(NotificationState).delete()
        db.commit()
    finally:
        db.close()
    client.put("/api/activity-settings", json={"stale_account_days": 30, "stale_opportunity_days": 14, "due_soon_days": 7})
    client.put("/api/admin/features/today_digest", json={"enabled": True})
    yield


@pytest.fixture(autouse=True, scope="module")
def _remove_my_accounts_at_the_end():
    """The temp database is shared with later test modules that count rows exactly: leave nothing behind."""
    yield
    db = SessionLocal()
    try:
        ids = [r[0] for r in db.execute(text("SELECT id FROM accounts WHERE name LIKE 'Biz %' OR name LIKE 'Priv %' OR name LIKE 'McpPriv%' OR name LIKE 'Renamed %'"))]
    finally:
        db.close()
    for account_id in ids:
        client.delete(f"/api/accounts/{account_id}")


def _sql(statement, **params):
    db = SessionLocal()
    try:
        db.execute(text(statement), params)
        db.commit()
    finally:
        db.close()


def _pair():
    """(business account id, personal account id, tag) with a distinct name each."""
    tag = _uniq()
    biz = client.post("/api/accounts", json={"name": f"Biz {tag}"}).json()["id"]
    personal = client.post("/api/accounts", json={"name": f"Priv {tag}", "is_personal": True}).json()["id"]
    return biz, personal, tag


def _note(account_id, title, **extra):
    r = client.post(f"/api/accounts/{account_id}/notes", json={"account_id": account_id, "title": title, "content": "body " + title, **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _activity(account_id, title, days=-1, **extra):
    r = client.post("/api/action-items", json={"account_id": account_id, "title": title, "due_date": (TODAY + timedelta(days=days)).isoformat(), **extra})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _deal(account_id, title, **extra):
    r = client.post("/api/opportunities", json={"title": title, "link": f"https://x.example/{title}", "account_id": account_id, **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    body = r.json()
    assert "error" not in body, body
    return body["result"]["structuredContent"]


# ----------------------------------------------------------------------------- account field


def test_is_personal_is_stored_listed_and_can_be_switched():
    biz, personal, tag = _pair()
    assert client.get(f"/api/accounts/{biz}").json()["is_personal"] is False
    assert client.get(f"/api/accounts/{personal}").json()["is_personal"] is True
    listed = {a["id"]: a["is_personal"] for a in client.get("/api/accounts", params={"limit": 500}).json()}
    assert listed[biz] is False and listed[personal] is True  # personal accounts ARE listed (the sidebar needs them)
    without = {a["id"] for a in client.get("/api/accounts", params={"limit": 500, "exclude_personal": "true"}).json()}
    assert biz in without and personal not in without
    assert client.put(f"/api/accounts/{biz}", json={"is_personal": True}).json()["is_personal"] is True
    assert client.put(f"/api/accounts/{biz}", json={"is_personal": False}).json()["is_personal"] is False
    assert client.put(f"/api/accounts/{biz}", json={"name": f"Renamed {tag}"}).json()["is_personal"] is False  # untouched when not sent


def test_hide_personal_accounts_preference_is_stored():
    assert client.get("/api/user-preferences").json()["hide_personal_accounts"] is False
    assert client.put("/api/user-preferences", json={"hide_personal_accounts": True}).json()["hide_personal_accounts"] is True
    assert client.get("/api/user-preferences").json()["hide_personal_accounts"] is True
    got = client.put("/api/user-preferences", json={"mask_account_names": True}).json()  # other keys leave it alone
    assert got["hide_personal_accounts"] is True and got["mask_account_names"] is True
    client.put("/api/user-preferences", json={"hide_personal_accounts": False, "mask_account_names": False})
    assert client.get("/api/user-preferences").json()["hide_personal_accounts"] is False


# ----------------------------------------------------------------------------- cross-account views


def test_activities_list_hides_personal_unless_include_private_or_explicit():
    biz, personal, tag = _pair()
    a_biz, a_priv = _activity(biz, f"b {tag}"), _activity(personal, f"p {tag}")
    ids = lambda **p: {a["id"] for a in client.get("/api/action-items", params={"limit": 500, **p}).json()}  # noqa: E731
    assert a_biz in ids() and a_priv not in ids()
    assert a_priv in ids(include_private="true")
    assert a_priv in ids(account_id=personal)  # explicit account always works


def test_opportunities_list_and_pipeline_summary_hide_personal():
    biz, personal, tag = _pair()
    _sql("UPDATE opportunities SET stage = NULL WHERE stage IS NOT NULL AND stage NOT IN ('engage','qualify','design','propose','negotiate','closing','closed')")  # rows other test modules left behind
    d_biz = _deal(biz, f"bd{tag}", stage="qualify", amount=1000, currency="EUR")
    d_priv = _deal(personal, f"pd{tag}", stage="qualify", amount=5000, currency="EUR")
    ids = lambda **p: {o["id"] for o in client.get("/api/opportunities", params=p).json()}  # noqa: E731
    assert d_biz in ids() and d_priv not in ids()
    assert d_priv in ids(include_private="true") and d_priv in ids(account_id=personal)

    def open_eur(**p):
        return client.get("/api/opportunities/summary", params=p).json()["open"]["amount"].get("EUR", 0)

    base = open_eur()
    assert open_eur(include_private="true") == base + 5000
    assert client.get("/api/opportunities/summary", params={"account_id": personal}).json()["open"]["amount"]["EUR"] == 5000


def test_search_and_tags_hide_personal_unless_include_private():
    biz, personal, tag = _pair()
    word = f"zebrafinch{tag.replace('-', '')}"
    n_biz, n_priv = _note(biz, f"{word} business"), _note(personal, f"{word} private", tags=[f"privtag{tag}"])

    def found(**p):
        r = client.get("/api/search", params={"query": word, "search_type": "fulltext", **p})
        assert r.status_code == 200, r.text
        return {x["note_id"] for x in r.json()}

    assert n_biz in found() and n_priv not in found()
    assert n_priv in found(include_private="true")
    assert n_priv in found(account_id=personal) and n_priv in found(account_ids=str(personal))
    assert f"privtag{tag}" not in client.get("/api/search/tags").json()["tags"]
    assert f"privtag{tag}" in client.get("/api/search/tags", params={"include_private": "true"}).json()["tags"]
    assert f"privtag{tag}" in client.get("/api/search/tags", params={"account_id": personal}).json()["tags"]


def test_statistics_leave_personal_out_unless_include_private_or_selected():
    biz, personal, tag = _pair()
    _note(biz, f"s {tag}")
    _note(personal, f"s {tag}")
    _note(personal, f"t {tag}")

    def totals(**p):
        return client.get("/api/statistics/overview", params=p).json()

    base = totals()
    with_private = totals(include_private="true")
    db = SessionLocal()
    try:  # every note and account of the personal accounts of this temp database
        personal_notes = db.execute(text("SELECT count(*) FROM notes WHERE account_id IN (SELECT id FROM accounts WHERE is_personal = 1)")).scalar()
        personal_accounts = db.execute(text("SELECT count(*) FROM accounts WHERE is_personal = 1 AND archived_at IS NULL")).scalar()
    finally:
        db.close()
    assert with_private["total_notes"] == base["total_notes"] + personal_notes and personal_notes >= 2
    assert with_private["total_accounts"] == base["total_accounts"] + personal_accounts
    only_personal = totals(account_ids=str(personal))
    assert only_personal["total_notes"] == 2  # an explicit selection works
    names = lambda **p: {a.get("account_name") or a.get("name") for a in client.get("/api/statistics/accounts", params=p).json().get("accounts", [])}  # noqa: E731
    assert f"Priv {tag}" not in names() and f"Priv {tag}" in names(include_private="true")


def test_week_in_review_leaves_personal_out_unless_include_private():
    biz, personal, tag = _pair()
    _note(biz, f"w {tag}")
    _note(personal, f"w {tag}")
    base = client.get("/api/review/week").json()
    full = client.get("/api/review/week", params={"include_private": "true"}).json()
    private_rows = [a for a in full["accounts"] if a["account_id"] not in {b["account_id"] for b in base["accounts"]}]
    assert any(a["account_id"] == personal for a in private_rows)
    assert full["totals"]["notes"] == base["totals"]["notes"] + sum(a["notes"] for a in private_rows) and private_rows
    assert all(a["account_id"] != personal for a in base["accounts"])


def test_product_heatmap_leaves_personal_out_unless_include_private_or_selected():
    biz, personal, tag = _pair()
    product = f"Widgetron{tag.replace('-', '')}"
    assert client.post("/api/product-highlights", json={"product_name": product}).status_code == 201
    _note(biz, f"about {product}")
    _note(personal, f"about {product}")
    accounts = lambda **p: {a["id"] for a in client.get("/api/statistics/products", params=p).json()["accounts"]}  # noqa: E731
    assert biz in accounts() and personal not in accounts()
    assert personal in accounts(include_private="true") and accounts(account_ids=str(personal)) == {personal}
    notes = lambda **p: client.get("/api/statistics/products/notes", params={"product": product, **p}).json()["total"]  # noqa: E731
    assert notes() == 1 and notes(include_private="true") == 2 and notes(account_id=personal) == 1


def test_cleanup_leaves_personal_out_unless_include_private():
    biz, personal, tag = _pair()
    a_biz, a_priv = _activity(biz, f"cb {tag}"), _activity(personal, f"cp {tag}")

    def overdue(**p):
        groups = client.get("/api/cleanup", params={"group": "overdue_activities", "limit": 200, **p}).json()["groups"]
        return {i["id"] for g in groups for i in g["items"]}

    assert a_biz in overdue() and a_priv not in overdue()
    assert a_priv in overdue(include_private="true")


def test_manager_report_includes_personal_only_when_selected():
    biz, personal, tag = _pair()
    _note(biz, f"m {tag}")
    _note(personal, f"m {tag}")
    now = date.today()
    window = {"dateRange": {"start": (now - timedelta(days=30)).isoformat(), "end": (now + timedelta(days=30)).isoformat()}, "useMilvus": False}

    def reported(ids, **extra):
        r = client.post("/api/manager-report/generate", json={"filters": {**window, "accountIds": ids, **extra}})
        assert r.status_code == 200, r.text
        return {a["account_id"] for a in r.json()["accounts"]}

    assert biz in reported([]) and personal not in reported([])
    assert personal in reported([], includePrivate=True)
    assert reported([personal]) == {personal}  # explicitly selected
    data = _mcp("bublex_get_manager_report_data", {"start_date": window["dateRange"]["start"], "end_date": window["dateRange"]["end"]})
    assert personal not in {a["account_id"] for a in data["report"]["accounts"]}
    data = _mcp("bublex_get_manager_report_data", {"start_date": window["dateRange"]["start"], "end_date": window["dateRange"]["end"], "account_ids": [personal]})
    assert {a["account_id"] for a in data["report"]["accounts"]} == {personal}


def test_calendar_feed_query_hides_personal_unless_include_private():
    from app.api.calendar import feed_query

    biz, personal, tag = _pair()
    a_biz, a_priv = _activity(biz, f"f {tag}", days=3), _activity(personal, f"f {tag}", days=3)
    db = SessionLocal()
    try:
        ids = lambda **kw: {i.id for i in feed_query(db, **kw).all()}  # noqa: E731
        assert a_biz in ids() and a_priv not in ids()
        assert a_priv in ids(include_private=True) and a_priv in ids(account_id=personal)
    finally:
        db.close()


def test_rag_filter_leaves_personal_notes_out_of_cross_account_context(monkeypatch):
    from app.models.note import Note
    from app.services.query_service import QueryService

    biz, personal, tag = _pair()
    n_biz, n_priv = _note(biz, f"r {tag}"), _note(personal, f"r {tag}")
    hits = [{"note_id": n_biz, "title": "alpha", "chunk_text": "x", "score": 0.9}, {"note_id": n_priv, "title": "beta", "chunk_text": "y", "score": 0.9}]
    db = SessionLocal()
    try:
        service = QueryService(db)
        monkeypatch.setattr(service.embedding_service, "generate_embedding", lambda *a, **k: [0.0])
        monkeypatch.setattr(service.milvus_service, "search", lambda *a, **k: [dict(h) for h in hits])
        monkeypatch.setattr(service.milvus_service, "get_all_notes_for_account", lambda *a, **k: [dict(h) for h in hits])
        ids = lambda **kw: {r["note_id"] for r in service.process_content_query("alpha beta what happened", **kw)["results"]}  # noqa: E731
        assert n_biz in ids() and n_priv not in ids()
        assert n_priv in ids(include_private=True)
        assert Note  # imported for clarity: the filter works on note ids
    finally:
        db.close()


# ----------------------------------------------------------------------------- Today, health


def test_today_lists_personal_activities_flagged_and_skips_quiet_and_stale_rows():
    biz, personal, tag = _pair()
    _activity(biz, f"tb {tag}")
    _activity(personal, f"tp {tag}")
    quiet_biz, quiet_personal, _ = _pair()  # accounts with nothing but an old note: only the business one is "quiet"
    for acc in (quiet_biz, quiet_personal):
        _note(acc, f"old {tag}")
    old = (NOW - timedelta(days=90)).strftime("%Y-%m-%d %H:%M:%S")
    _sql("UPDATE notes SET created_at = :s, updated_at = :s WHERE account_id IN (:a, :b)", s=old, a=quiet_biz, b=quiet_personal)
    _deal(biz, f"ob{tag}", stage="qualify")
    _deal(personal, f"op{tag}", stage="qualify")

    rows = client.get("/api/notifications", params={"status": "all", "limit": 500}).json()["notifications"]
    by_account = lambda acc, kind: [r for r in rows if r["account_id"] == acc and r["kind"] == kind]  # noqa: E731
    personal_activity = by_account(personal, "activity_overdue")
    assert len(personal_activity) == 1 and personal_activity[0]["is_personal"] is True
    business_activity = by_account(biz, "activity_overdue")
    assert len(business_activity) == 1 and business_activity[0]["is_personal"] is False
    assert by_account(quiet_biz, "account_stale") and not by_account(quiet_personal, "account_stale")
    assert by_account(biz, "opportunity_stale") and not by_account(personal, "opportunity_stale")


def test_health_is_none_for_personal_accounts():
    biz, personal, tag = _pair()
    _note(personal, f"h {tag}")
    health = client.get("/api/accounts/health", params={"account_ids": f"{biz},{personal}"}).json()
    assert health[str(personal)]["level"] == "no_data" and health[str(personal)]["score"] is None and health[str(personal)]["personal"] is True
    assert "personal" not in health[str(biz)]
    mcp_account = _mcp("bublex_get_account", {"account_id": personal})["account"]
    assert mcp_account["is_personal"] is True and mcp_account["health"]["level"] == "no_data"


# ----------------------------------------------------------------------------- MCP


def test_mcp_list_and_find_tools_take_include_private():
    biz, personal, tag = _pair()
    n_priv = _note(personal, f"mcp {tag}")
    a_priv = _activity(personal, f"mcp {tag}")
    r_priv = _deal(personal, f"mcpd{tag}", stage="qualify")
    accounts = lambda **a: {x["id"] for x in _mcp("bublex_list_accounts", {"query": tag, "limit": 200, **a})["accounts"]}  # noqa: E731
    assert biz in accounts() and personal not in accounts() and personal in accounts(include_private=True)
    notes = lambda **a: {x["id"] for x in _mcp("bublex_list_notes", {"query": f"mcp {tag}", "limit": 200, **a})["notes"]}  # noqa: E731
    assert n_priv not in notes() and n_priv in notes(include_private=True) and n_priv in notes(account_id=personal)
    assert n_priv not in {x["id"] for x in _mcp("bublex_search_notes", {"query": f"mcp {tag}"})["notes"]}
    assert n_priv in {x["id"] for x in _mcp("bublex_search_notes", {"query": f"mcp {tag}", "include_private": True})["notes"]}
    acts = lambda **a: {x["id"] for x in _mcp("bublex_list_action_items", {"query": f"mcp {tag}", "limit": 200, **a})["action_items"]}  # noqa: E731
    assert a_priv not in acts() and a_priv in acts(include_private=True) and a_priv in acts(account_id=personal)
    deals = lambda **a: {x["id"] for x in _mcp("bublex_list_opportunities", a)["opportunities"]}  # noqa: E731
    assert r_priv not in deals() and r_priv in deals(include_private=True) and r_priv in deals(account_id=personal)
    found = lambda **a: {x["id"] for x in _mcp("bublex_find", {"query": f"Priv {tag}", **a})["accounts"]}  # noqa: E731
    assert personal not in found() and personal in found(include_private=True)
    assert not [n for n in _mcp("bublex_find", {"query": f"mcp {tag}", "types": ["notes"]})["notes"]]
    assert _mcp("bublex_find", {"query": f"mcp {tag}", "types": ["notes"], "include_private": True})["notes"]
    cleanup = lambda **a: {i["id"] for g in _mcp("bublex_get_cleanup", {"group": "overdue_activities", "limit": 100, **a})["groups"] for i in g["items"]}  # noqa: E731
    assert a_priv not in cleanup() and a_priv in cleanup(include_private=True)


def test_mcp_creates_and_updates_personal_accounts():
    tag = _uniq()
    created = _mcp("bublex_create_account", {"name": f"McpPriv {tag}", "is_personal": True})
    assert created["account"]["is_personal"] is True
    acc = created["account"]["id"]
    assert _mcp("bublex_update_account", {"account_id": acc, "is_personal": False})["account"]["is_personal"] is False
    assert _mcp("bublex_update_account", {"account_id": acc, "is_personal": True})["account"]["is_personal"] is True
    assert _mcp("bublex_update_account", {"account_id": acc, "name": f"McpPriv2 {tag}"})["account"]["is_personal"] is True


# ----------------------------------------------------------------------------- export / helper


def test_account_export_keeps_the_personal_flag_and_scope_helper_respects_it():
    from app.services.archive_filter import scope_account_ids

    biz, personal, tag = _pair()
    from app.services import account_export_service as export_service

    db = SessionLocal()
    try:
        bundle = export_service.export_account(db, personal, ["notes"])
        assert bundle["account"]["is_personal"] is True
        assert export_service.export_account(db, biz, ["notes"])["account"]["is_personal"] is False
        everything = scope_account_ids(db, None)
        assert everything is not None and personal not in everything and biz in everything
        with_private = scope_account_ids(db, None, include_private=True)
        assert with_private is None or personal in with_private
        assert scope_account_ids(db, [personal]) == [personal]  # explicit selection works
    finally:
        db.close()


def test_agent_turn_include_private_reaches_the_tools_and_health_list_drops_personal():
    from app.services import agent_service

    biz, personal, tag = _pair()
    db = SessionLocal()
    try:
        names = lambda: {a["id"] for a in __import__("json").loads(agent_service.run_tool(db, "bublex_list_accounts", {"query": f"Priv {tag}"}, internal=True)[0])["accounts"]}  # noqa: E731
        assert personal not in names()
        token = agent_service.INCLUDE_PRIVATE.set(True)
        try:
            assert personal in names()
        finally:
            agent_service.INCLUDE_PRIVATE.reset(token)
    finally:
        db.close()
    assert str(personal) not in client.get("/api/accounts/health").json()
    assert client.get("/api/accounts/health", params={"include_private": "true"}).json()[str(personal)]["level"] == "no_data"
