"""Chat capture (#275): pasted text, Slack and Teams links against a pretended service, no second copy, the switch."""
import os
import sys
import tempfile

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_chat_capture.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import features  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.models.person import Person  # noqa: E402
from app.services import chat_capture as svc  # noqa: E402
from app.services.connections import http, microsoft, store  # noqa: E402

init_db()
client = TestClient(app)
API = "/api/chat-capture"
PASTED = "Alex Morgan  10:31 AM\nThe pilot works <script>alert(1)</script>\n\nPriya Nair  10:33 AM\nGreat, *next step* is the order"
SLACK = "https://acme.slack.com/archives/C0123ABC/p1766654700000200?thread_ts=1766654600.000100&cid=C0123ABC"


def _flag(on):
    db = SessionLocal()
    features.set_enabled(db, svc.FLAG, on)
    db.close()


@pytest.fixture()
def account(tmp_path, monkeypatch):
    monkeypatch.setenv("BUBLEX_CONNECTIONS_DIR", str(tmp_path))
    monkeypatch.setenv("BUBLEX_SECRET_STORE", "file")
    monkeypatch.setattr(http.time, "sleep", lambda s: None)
    monkeypatch.setattr(http, "transport", httpx.MockTransport(lambda r: pytest.fail(f"unexpected call {r.url}")))
    store.delete_token(svc.SLACK_TOKEN)
    microsoft._access.clear()
    _flag(True)
    db = SessionLocal()
    row, person = Account(name="Acme Retail (chat)"), Person(name="Priya Nair")
    db.add_all([row, person])
    db.commit()
    ids = row.id, person.id
    db.close()
    yield ids[0]
    db = SessionLocal()
    db.query(Note).filter(Note.account_id == ids[0]).delete()
    db.query(Account).filter(Account.id == ids[0]).delete()
    db.query(Person).filter(Person.id == ids[1]).delete()
    db.commit()
    db.close()
    store.delete_token(svc.SLACK_TOKEN)
    _flag(False)


def _import(account, value, **more):
    if "confirm" not in more:
        more["confirm"] = client.post(f"{API}/preview", json={"input": value}).json().get("confirm", "")
    return client.post(f"{API}/import", json={"input": value, "account_id": account, **more})


def _notes(account):
    db = SessionLocal()
    try:
        return [(n.title, n.content, n.is_sensitive) for n in db.query(Note).filter(Note.account_id == account)]
    finally:
        db.close()


@pytest.mark.parametrize("line", ["Budget review moved to 12:00", "Can we meet tomorrow at 10:30", "Deadline is 12:00", "Call with Priya at 9:15 AM"])
def test_a_sentence_that_ends_with_a_time_is_no_person(account, line):
    p = client.post(f"{API}/preview", json={"input": f"Alex Morgan  10:31 AM\n{line}\n\nPriya Nair  10:33 AM\nFine"}).json()
    assert p["people"] == ["Alex Morgan", "Priya Nair"] and p["title"] == f"Chat: {line}"


@pytest.mark.parametrize("name", ["Alex Morgan", "Ludwig van Beethoven", "alex.morgan", "Morgan, Alex (Acme Retail)", "Dr. Priya Nair-Morgan", "Élodie Martin", "O'Brien"])
def test_names_in_front_of_a_time_are_people(account, name):
    p = client.post(f"{API}/preview", json={"input": f"{name}  10:31\nThe pilot works"}).json()
    assert p["people"] == [name] and p["title"] == "Chat: The pilot works"


def test_pasted_text_becomes_a_note_once_without_any_call(account):
    p = client.post(f"{API}/preview", json={"input": PASTED}).json()
    assert p["people"] == ["Alex Morgan", "Priya Nair"] and p["duplicate"] is None and p["title"].startswith("Chat: The pilot works")
    assert {x["name"] for x in p["suggestions"]["people"]} == {"Priya Nair"} and not _notes(account)
    r = _import(account, PASTED, is_sensitive=True)
    assert r.status_code == 201 and r.json()["created"], r.text
    [(_, content, sensitive)] = _notes(account)
    assert sensitive and "<script>" not in content and "Priya Nair" in content and "Source: Chat · " in content
    again = _import(account, PASTED.replace("\n\n", "\n \n")).json()
    assert again["duplicate"] and not again["created"] and len(_notes(account)) == 1
    assert _import(account, PASTED, allow_duplicate=True).json()["created"] and len(_notes(account)) == 2


def _slack(calls):
    def handle(request):
        method, q = request.url.path.rsplit("/", 1)[1], request.url.params
        calls.append((method, dict(q)))
        assert request.headers["authorization"] == "Bearer xoxp-secret-1" and request.method == "GET"
        if method == "auth.test":
            return httpx.Response(200, json={"ok": True, "team": "Acme"})
        if method == "users.info":
            return httpx.Response(200, json={"ok": True, "user": {"real_name": {"U1": "Alex Morgan", "U2": "Priya Nair"}[q["user"]], "profile": {}}})
        assert method == "conversations.replies" and q["ts"] == "1766654600.000100" and q["channel"] == "C0123ABC"
        if not q.get("cursor"):
            return httpx.Response(200, json={"ok": True, "messages": [{"user": "U1", "ts": "1766654600.000100", "text": "Hi <@U2>, see <https://acme.example/x|the plan> &amp; reply"}], "response_metadata": {"next_cursor": "n"}})
        return httpx.Response(200, json={"ok": True, "messages": [{"user": "U2", "ts": "1766654700.000200", "text": "Done", "files": [{"name": "plan.pdf"}]}], "response_metadata": {"next_cursor": ""}})
    return httpx.MockTransport(handle)


def test_a_slack_link_reads_the_whole_thread(account, monkeypatch):
    assert client.post(f"{API}/preview", json={"input": SLACK}).status_code == 400  # not connected
    calls = []
    monkeypatch.setattr(http, "transport", _slack(calls))
    r = client.put(f"{API}/slack-token", json={"token": "xoxp-secret-1"})
    assert r.json() == {"slack": True, "workspace": "Acme"}
    p = client.post(f"{API}/preview", json={"input": SLACK}).json()
    assert p["messages"] == 2 and p["people"] == ["Alex Morgan", "Priya Nair"]
    assert "@Priya Nair" in p["content"] and "the plan" in p["content"] and "plan.pdf" in p["content"]
    for old in ("", "0123456789abcdef"):  # never shown, or the thread has grown since
        assert _import(account, SLACK, confirm=old).status_code == 409 and not _notes(account)
    assert _import(account, SLACK).json()["created"]
    other_message_of_the_thread = SLACK.replace("p1766654700000200", "p1766654600000100")
    assert _import(account, other_message_of_the_thread).json()["duplicate"]
    assert "xoxp" not in client.get(API).text
    assert client.delete(f"{API}/slack-token").status_code == 204 and client.get(API).json()["slack"] is False


def test_slack_problems_are_readable(account, monkeypatch):
    store.set_token(svc.SLACK_TOKEN, "xoxp-secret-1")
    for code, text in (("token_revoked", "did not accept"), ("channel_not_found", "does not find"), ("missing_scope", "channels:history")):
        monkeypatch.setattr(http, "transport", httpx.MockTransport(lambda r, c=code: httpx.Response(200, json={"ok": False, "error": c, "needed": "channels:history"})))
        r = client.post(f"{API}/preview", json={"input": SLACK})
        assert 400 <= r.status_code < 600 and r.status_code not in (401, 500) and text in r.json()["detail"]


def test_teams_channel_thread_and_chat_message(account, monkeypatch):
    monkeypatch.setattr(microsoft, "access_token", lambda feature, **k: "a1")

    def handle(request):
        path = request.url.path
        def msg(i, name, html, **more):
            return {"id": i, "messageType": "message", "createdDateTime": f"2026-12-20T10:0{i}:00.123Z", "from": {"user": {"displayName": name}}, "body": {"contentType": "html", "content": html}, **more}
        if path.endswith("/replies"):
            return httpx.Response(200, json={"value": [msg("3", "Priya Nair", "<p>Later</p>"), msg("2", "Alex Morgan", "<p>Earlier</p>"), msg("4", "Alex Morgan", "gone", deletedDateTime="2026-12-20T11:00:00Z")]})
        if "/channels/" in path:
            assert path.endswith("/messages/1")
            return httpx.Response(200, json=msg("1", "Priya Nair", "<p>Start</p>"))
        return httpx.Response(200, json=msg("1", "Alex Morgan", "<b>Only this</b>"))

    monkeypatch.setattr(http, "transport", httpx.MockTransport(handle))
    link = "https://teams.microsoft.com/l/message/19%3aabc%40thread.tacv2/2?groupId=g-1&tenantId=t&parentMessageId=1"
    p = client.post(f"{API}/preview", json={"input": link}).json()
    assert p["source"] == "Teams" and p["messages"] == 3 and p["date"] == "2026-12-20"
    assert p["content"].index("Start") < p["content"].index("Earlier") < p["content"].index("Later") and "gone" not in p["content"]
    chat = client.post(f"{API}/preview", json={"input": "https://teams.microsoft.com/l/message/19%3axyz%40unq.gbl.spaces/1?context=%7B%7D"}).json()
    assert chat["messages"] == 1 and "Only this" in chat["content"]


def test_other_links_are_not_opened(account):
    for link in ("https://evil.example/archives/C1/p1766654700000200", "https://acme.slack.com.evil.example/archives/C1/p1766654700000200", "https://acme.slack.com/archives/C1", "http://localhost:8000/x"):
        assert client.post(f"{API}/preview", json={"input": link}).status_code == 400


def test_mcp_shows_first_then_saves(account):
    args = {"chat": PASTED, "account": "Acme Retail (chat)"}
    dry = mcp_api._call_tool({"name": "bublex_create_note_from_chat", "arguments": args})
    assert not dry.get("isError") and not _notes(account)
    saved = mcp_api._call_tool({"name": "bublex_create_note_from_chat", "arguments": {**args, "dry_run": False}})
    assert not saved.get("isError") and len(_notes(account)) == 1, saved


def test_switched_off(account):
    _flag(False)
    assert client.get(API).status_code == 403
    assert client.post(f"{API}/preview", json={"input": SLACK}).status_code == 403
    assert _import(account, PASTED).status_code == 403
    assert client.put(f"{API}/slack-token", json={"token": "xoxp-secret-1"}).status_code == 403
    assert "bublex_create_note_from_chat" not in {t["name"] for t in mcp_api._listed_tools()}
    assert mcp_api._call_tool({"name": "bublex_create_note_from_chat", "arguments": {"chat": PASTED, "dry_run": False}})["isError"]
    assert not _notes(account)
