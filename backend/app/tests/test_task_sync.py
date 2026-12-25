"""Task sync (#276): the plan, Todoist and To Do against a pretended service, Reminders through the Mac app, the switch."""
import json
import os
import sys
import tempfile
from datetime import date, datetime

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_task_sync.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import features  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem, ActionItemNote, ActionItemStatus  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import task_sync as svc  # noqa: E402
from app.services.connections import http, microsoft, store  # noqa: E402

init_db()
client = TestClient(app)
API = "/api/task-sync"
CLIENT_ID = "11111111-2222-3333-4444-555555555555"


def _flag(on):
    db = SessionLocal()
    features.set_enabled(db, svc.FLAG, on)
    db.close()


class FakeTodoist:
    """Keeps tasks the way Todoist does: a completed one is no longer listed."""

    def __init__(self):
        self.tasks, self.calls, self.fail_after = {}, [], None

    def __call__(self, request):
        path, body = request.url.path.removeprefix("/api/v1"), json.loads(request.content or b"{}")
        assert request.url.host == "api.todoist.com" and request.headers["authorization"] == "Bearer secret-token-1"
        self.calls.append((request.method, path, body))
        assert request.method != "DELETE"
        if request.method == "GET" and path == "/projects":
            return httpx.Response(200, json={"results": [{"id": "p1", "name": "Bublex"}], "next_cursor": None})
        if request.method == "GET" and path == "/tasks":
            rows = [{"id": i, "description": t["description"]} for i, t in self.tasks.items() if not t["done"] and not t.get("gone")]
            start = int(request.url.params.get("cursor") or 0)  # two pages, to see that all are read
            more = str(start + 1) if start + 1 < len(rows) else None
            return httpx.Response(200, json={"results": rows[start:start + 1], "next_cursor": more})
        if request.method == "GET":
            return httpx.Response(200, json={"items": [{"id": i} for i, t in self.tasks.items() if t["done"]], "next_cursor": None})
        if self.fail_after is not None:
            if self.fail_after == 0:
                return httpx.Response(503)
            self.fail_after -= 1
        if path == "/tasks":
            task = str(len(self.tasks) + 1)
            self.tasks[task] = {"content": body["content"], "due": body.get("due_date"), "description": body["description"], "done": False}
            return httpx.Response(200, json={"id": task})
        task, _, action = path.removeprefix("/tasks/").partition("/")
        if action:
            self.tasks[task]["done"] = action == "close"
            return httpx.Response(204)
        self.tasks[task].update(content=body["content"], due=body.get("due_date"))
        return httpx.Response(200, json={"id": task})

    def writes(self):
        return [c for c in self.calls if c[0] != "GET"]


@pytest.fixture()
def world(tmp_path, monkeypatch):
    """The switch on, an empty settings folder, no other activities, one account with three activities."""
    monkeypatch.setenv("BUBLEX_CONNECTIONS_DIR", str(tmp_path))
    monkeypatch.setenv("BUBLEX_SECRET_STORE", "file")
    monkeypatch.setattr(http.time, "sleep", lambda s: None)
    microsoft._access.clear()
    microsoft._pending.clear()
    _flag(True)
    db = SessionLocal()
    accounts = [Account(name="Acme Retail (tasks)"), Account(name="Family (tasks)", is_personal=True)]
    db.add_all(accounts)
    db.flush()
    note = Note(account_id=accounts[0].id, title="Secret", is_sensitive=True, position=0)
    db.add(note)
    db.flush()
    items = [ActionItem(account_id=accounts[0].id, title="Send offer", due_date=date(2027, 1, 15)), ActionItem(account_id=accounts[0].id, title="Call back"),
             ActionItem(account_id=accounts[1].id, title="Dentist"), ActionItem(account_id=accounts[0].id, title="Secret thing"),
             ActionItem(account_id=accounts[0].id, title="Long done", status=ActionItemStatus.COMPLETED)]
    db.add_all(items)
    db.flush()
    db.add(ActionItemNote(action_item_id=items[3].id, note_id=note.id))
    db.commit()
    ids, account_ids = [i.id for i in items], [a.id for a in accounts]
    db.close()
    real = svc.activities  # the test database is shared: only the activities of this test take part
    monkeypatch.setattr(svc, "activities", lambda db, cfg: [a for a in real(db, cfg) if a.id in ids])
    yield ids
    monkeypatch.undo()
    db = SessionLocal()
    db.query(ActionItemNote).filter(ActionItemNote.action_item_id.in_(ids)).delete()
    db.query(ActionItem).filter(ActionItem.account_id.in_(account_ids)).delete()
    db.query(Note).filter(Note.account_id.in_(account_ids)).delete()
    db.query(Account).filter(Account.id.in_(account_ids)).delete()
    db.commit()
    db.close()
    _flag(False)


@pytest.fixture()
def todoist(world, monkeypatch):
    fake = FakeTodoist()
    monkeypatch.setattr(http, "transport", httpx.MockTransport(fake))
    assert client.put(f"{API}/todoist-token", json={"token": "secret-token-1"}).status_code == 200
    r = client.put(API, json={"provider": "todoist"})
    assert r.json()["signed_in"] and "secret-token-1" not in r.text
    assert client.get(f"{API}/lists").json() == [{"id": "p1", "name": "Bublex"}]
    client.put(API, json={"target": {"id": "p1", "name": "Bublex"}})
    return fake


def start():
    client.put(API, json={"started": True})
    return sync()


def sync():
    r = client.post(f"{API}/run")
    assert r.status_code == 200, r.text
    return r.json()


def edit(item_id, **values):
    r = client.put(f"/api/action-items/{item_id}", json=values)
    assert r.status_code == 200, r.text


def status(item_id):
    return client.get(f"/api/action-items/{item_id}").json()["status"]


def titles(fake):
    return {t["content"]: t["done"] for t in fake.tasks.values()}


def test_preview_first_then_only_title_date_and_account_leave(todoist, world):
    p = client.get(f"{API}/preview").json()
    assert p["counts"]["new"] == 2 and {c["title"] for c in p["changes"]} == {"Send offer", "Call back"}
    assert client.post(f"{API}/run").status_code == 400 and not todoist.writes()  # not started yet
    out = start()
    assert out["counts"]["new"] == 2 and out["remaining"] == 0
    assert titles(todoist) == {"Send offer": False, "Call back": False}  # no personal, sensitive or completed activity
    offer = todoist.tasks["1"]
    assert offer["due"] == "2027-01-15" and offer["description"].startswith("Acme Retail (tasks)\nBublex activity ")
    before = len(todoist.writes())
    assert sync()["counts"] == dict.fromkeys(out["counts"], 0) and len(todoist.writes()) == before


def test_done_and_open_go_both_ways(todoist, world):
    start()
    todoist.tasks["1"]["done"] = True
    edit(world[1], status="completed")
    out = sync()["counts"]
    assert (out["done_here"], out["ticked_off_there"]) == (1, 1)
    assert status(world[0]) == "completed" and todoist.tasks["2"]["done"]
    todoist.tasks["2"]["done"] = False
    edit(world[0], status="open")
    sync()
    assert status(world[1]) == "open" and not todoist.tasks["1"]["done"]


def test_title_and_date_come_from_bublex_and_own_notes_stay(todoist, world):
    start()
    todoist.tasks["1"]["description"] += "\nmy own text"
    edit(world[0], title="Send the new offer", due_date=None)
    assert sync()["counts"]["changed"] == 1
    assert todoist.tasks["1"]["content"] == "Send the new offer" and todoist.tasks["1"]["due"] is None
    assert todoist.tasks["1"]["description"].endswith("my own text")


def test_a_missing_task_is_not_done_and_not_made_again(todoist, world):
    start()
    todoist.tasks["1"]["gone"] = True
    sync()
    assert status(world[0]) == "open" and len(todoist.tasks) == 2
    assert client.get(f"{API}/preview").json()["missing"] == 1
    client.post(f"{API}/make-missing")
    sync()
    assert len(todoist.tasks) == 3 and sum(t["content"] == "Call back" for t in todoist.tasks.values()) == 1


def test_making_missing_tasks_again_keeps_what_was_ticked_off(todoist, world):
    start()
    todoist.tasks["1"]["gone"] = True
    todoist.tasks["2"]["done"] = True
    assert client.post(f"{API}/make-missing").status_code == 200
    sync()
    assert status(world[1]) == "completed" and titles(todoist)["Call back"] and len(todoist.tasks) == 3


def test_an_archived_completed_activity_opens_again(todoist, world):
    start()
    edit(world[0], status="completed")
    sync()
    edit(world[0], is_archived=True)
    sync()
    todoist.tasks["1"]["done"] = False
    sync()
    sync()
    row = client.get(f"/api/action-items/{world[0]}").json()
    assert row["status"] == "open" and row["is_archived"] is False and not todoist.tasks["1"]["done"]


def test_a_task_stays_in_sync_when_its_date_is_removed(todoist, world):
    client.put(API, json={"only_due": True})
    start()
    edit(world[0], due_date=None)
    sync()
    assert todoist.tasks["1"]["due"] is None
    todoist.tasks["1"]["done"] = True
    sync()
    assert status(world[0]) == "completed" and len(todoist.tasks) == 1


@pytest.mark.parametrize("permanent", [False, True])
def test_the_activity_of_a_deleted_sensitive_note_is_never_sent(todoist, world, permanent):
    start()
    db = SessionLocal()
    note_id = db.query(ActionItemNote.note_id).filter(ActionItemNote.action_item_id == world[3]).scalar()
    db.close()
    _flag(False)  # remembered while the switch is off too
    assert client.delete(f"/api/notes/{note_id}", params={"permanent": permanent}).status_code in (200, 204)
    _flag(True)
    sync()
    assert "Secret thing" not in titles(todoist)


def test_a_new_sign_in_starts_the_background_sync_again(todoist, world, monkeypatch):
    start()
    store.set_token("todoist", "")
    monkeypatch.setattr(http, "transport", httpx.MockTransport(lambda r: httpx.Response(401)))
    svc.run_scheduled()
    store.set_token("todoist", "secret-token-1")
    assert client.post(f"{API}/run").status_code == 400
    monkeypatch.setattr(http, "transport", httpx.MockTransport(todoist))
    edit(world[0], status="completed")
    svc.run_scheduled()
    assert not todoist.tasks["1"]["done"]  # waits
    assert client.put(f"{API}/todoist-token", json={"token": "secret-token-1"}).status_code == 200
    svc.run_scheduled()
    assert todoist.tasks["1"]["done"]


def test_no_duplicates_after_a_crash(todoist, world, monkeypatch):
    client.put(API, json={"started": True})
    monkeypatch.setattr(svc, "_save_link", lambda *a: (_ for _ in ()).throw(KeyboardInterrupt()))
    with pytest.raises(KeyboardInterrupt):
        svc.run(SessionLocal())
    assert len(todoist.tasks) == 1
    monkeypatch.undo()
    links = {}
    acts = [svc.Activity(1, "1-1", "A", None, "Acme", "open")]
    ops = svc.plan(acts, links, [svc.Task("t9", False, "Acme\nBublex activity 1-1\nown text")])
    assert [o.kind for o in ops] == ["link", "update"]
    for op in ops:
        svc.record(links, op, op.task)
    assert links == {"1-1": {"task": "t9", "title": "A", "due": None, "done": False}}
    assert svc.plan(acts, links, [svc.Task("t9", False)]) == []


def test_an_outage_keeps_what_was_done(todoist, world):
    client.put(API, json={"started": True})
    todoist.fail_after = 1
    assert client.post(f"{API}/run").status_code == 502
    assert "error" in client.get(API).json()["last"]
    todoist.fail_after = None
    sync()
    assert sorted(titles(todoist)) == ["Call back", "Send offer"] and len(todoist.tasks) == 2


def test_cancelled_ticks_off_deleted_is_left_alone(todoist, world):
    start()
    edit(world[0], status="cancelled")
    client.delete(f"/api/action-items/{world[1]}")
    sync()
    assert titles(todoist) == {"Send offer": True, "Call back": False}


def test_another_list_leaves_the_old_one_alone_and_needs_a_new_start(todoist, world):
    start()
    r = client.put(API, json={"target": {"id": "p2", "name": "Other"}}).json()
    assert r["started"] is False and r["last"] is None
    client.put(API, json={"target": {"id": "p1", "name": "Bublex"}, "started": True})
    before = len(todoist.writes())
    client.put(API, json={"started": True})
    sync()
    assert len(todoist.writes()) == before


def test_personal_accounts_and_only_with_a_date(todoist, world):
    client.put(API, json={"include_personal": True})
    assert client.get(f"{API}/preview").json()["counts"]["new"] == 3
    client.put(API, json={"include_personal": False, "only_due": True})
    assert client.get(f"{API}/preview").json()["counts"]["new"] == 1


def test_a_wrong_token_is_not_kept(world, monkeypatch):
    monkeypatch.setattr(http, "transport", httpx.MockTransport(lambda r: httpx.Response(401, json={"error": "bad secret-token-9"})))
    r = client.put(f"{API}/todoist-token", json={"token": "secret-token-9"})
    assert r.status_code == 400 and "secret-token-9" not in r.text and not store.has_token("todoist")


def test_the_id_of_a_deleted_activity_is_another_activity():
    links = {"7-100": {"task": "t1", "title": "Old", "due": None, "done": False}}
    ops = svc.plan([svc.Activity(7, "7-200", "New", None, "Acme", "open")], links, [svc.Task("t1", True)])
    assert [(o.kind, o.key) for o in ops] == [("forget", "7-100"), ("create", "7-200")]


def test_the_key_does_not_depend_on_the_time_zone(world, monkeypatch):
    import time

    db = SessionLocal()
    keys = []
    for zone in ("Europe/Berlin", "America/New_York"):
        monkeypatch.setenv("TZ", zone)
        time.tzset()
        keys.append([a.key for a in svc.activities(db, {})])
    db.close()
    monkeypatch.delenv("TZ")
    time.tzset()
    assert keys[0] == keys[1]


# --------------------------------------------------------------------------- Microsoft


def test_microsoft_sign_in_and_to_do(world, monkeypatch):
    tasks, seen = {}, []

    def fake(request):
        path = request.url.path
        seen.append(path)
        if request.url.host == "login.microsoftonline.com":
            form = dict(httpx.QueryParams(request.content.decode()))
            if path.endswith("/devicecode"):
                assert form["scope"] == "Tasks.ReadWrite offline_access"
                return httpx.Response(200, json={"device_code": "d", "user_code": "ABC-123", "verification_uri": "https://microsoft.com/devicelogin", "interval": 5, "expires_in": 900})
            if form["grant_type"] == "refresh_token":
                return httpx.Response(200, json={"access_token": "a2", "refresh_token": "r2", "expires_in": 3600})
            if seen.count(path) == 1:
                return httpx.Response(400, json={"error": "authorization_pending"})
            return httpx.Response(200, json={"access_token": "a1", "refresh_token": "r1", "expires_in": 3600})
        if request.headers["authorization"] == "Bearer a1" and len(tasks) == 1:
            return httpx.Response(401, json={"error": {"code": "InvalidAuthenticationToken"}})  # withdrawn early
        body = json.loads(request.content or b"{}")
        if request.method == "GET" and path.endswith("/lists"):
            if "skip" in str(request.url):
                return httpx.Response(200, json={"value": [{"id": "L2", "displayName": "Bublex"}]})
            return httpx.Response(200, json={"value": [{"id": "L1", "displayName": "Tasks"}], "@odata.nextLink": "https://graph.microsoft.com/v1.0/me/todo/lists?$skip=1"})
        if request.method == "GET":
            return httpx.Response(200, json={"value": [{"id": k, **v} for k, v in tasks.items()]})
        if request.method == "POST":
            tasks[f"t{len(tasks)}"] = {"status": "notStarted", **body}
            return httpx.Response(201, json={"id": f"t{len(tasks) - 1}"})
        assert request.method == "PATCH"
        tasks[path.rsplit("/", 1)[1]].update(body)
        return httpx.Response(200, json={})

    monkeypatch.setattr(http, "transport", httpx.MockTransport(fake))
    base = "/api/microsoft/task_sync"
    assert client.post(f"{base}/start", json={"client_id": "x"}).status_code == 400
    assert client.post(f"{base}/start", json={"client_id": CLIENT_ID, "tenant": "a/b"}).status_code == 400
    assert client.post(f"{base}/start", json={"client_id": CLIENT_ID}).json()["user_code"] == "ABC-123"
    assert client.post(f"{base}/poll").json() == {"state": "waiting"}
    assert client.post(f"{base}/poll").json() == {"state": "signed_in"}
    client.put(API, json={"provider": "microsoft"})
    assert [row["name"] for row in client.get(f"{API}/lists").json()] == ["Tasks", "Bublex"]
    client.put(API, json={"target": {"id": "L2", "name": "Bublex"}})
    start()
    assert {t["title"] for t in tasks.values()} == {"Send offer", "Call back"}
    assert tasks["t0"]["dueDateTime"] == {"dateTime": "2027-01-15T00:00:00", "timeZone": "UTC"} and "dueDateTime" not in tasks["t1"]
    assert store.get_token("microsoft-task_sync") == "r2"
    tasks["t0"]["status"] = "completed"
    edit(world[1], status="completed")
    sync()
    assert status(world[0]) == "completed" and tasks["t1"]["status"] == "completed"
    assert "r2" not in client.get(base).text and "a2" not in client.get(API).text
    assert client.delete(base).status_code == 204 and client.get(base).json()["signed_in"] is False


def test_no_call_to_another_host_and_no_redirects(monkeypatch):
    monkeypatch.setattr(http, "transport", httpx.MockTransport(lambda r: httpx.Response(302, headers={"location": "https://evil.example/"})))
    for url in ("http://graph.microsoft.com/x", "https://evil.example/x", "https://graph.microsoft.com@evil.example/", "https://graph.microsoft.com:8443/"):
        with pytest.raises(http.ConnectionProblem, match="not allowed"):
            http.call("Test", "GET", url, hosts=["graph.microsoft.com"])
    with pytest.raises(http.ConnectionProblem, match="another address"):
        http.call("Test", "GET", "https://graph.microsoft.com/x", hosts=["graph.microsoft.com"])


# --------------------------------------------------------------------------- Reminders


def test_reminders_through_the_mac_app(world):
    client.put(API, json={"provider": "reminders"})
    assert client.post(f"{API}/reminders/plan", json={"tasks": []}).json()["active"] is False
    client.put(API, json={"started": True})
    out = client.post(f"{API}/reminders/plan", json={"tasks": []}).json()
    assert out["list"] == "Bublex" and [o["kind"] for o in out["operations"]] == ["create", "create"]
    # the app made the first one and was closed before it could report it: the marker finds it again
    first, second = out["operations"]
    again = client.post(f"{API}/reminders/plan", json={"tasks": [{"id": "R1", "done": False, "text": first["notes"]}]}).json()
    assert [(o["kind"], o["task"]) for o in again["operations"]] == [("update", "R1"), ("create", "")]
    r = client.post(f"{API}/reminders/done", json={"results": [{"operation": again["operations"][0], "task": "R1"}, {"operation": again["operations"][1], "task": "R2"}]})
    assert r.status_code == 204, r.text
    tasks = [{"id": "R1", "done": True, "text": first["notes"]}, {"id": "R2", "done": False, "text": second["notes"]}]
    assert client.post(f"{API}/reminders/plan", json={"tasks": tasks}).json()["operations"] == []
    assert status(world[0]) == "completed" and status(world[1]) == "open"


def test_a_deleted_reminder_can_be_made_again(world):
    client.put(API, json={"provider": "reminders"})
    client.put(API, json={"started": True})
    made = client.post(f"{API}/reminders/plan", json={"tasks": []}).json()["operations"]
    client.post(f"{API}/reminders/done", json={"results": [{"operation": o, "task": f"R{i}"} for i, o in enumerate(made)]})
    left = {"tasks": [{"id": "R0", "done": False, "text": made[0]["notes"]}]}
    assert client.post(f"{API}/reminders/plan", json=left).json()["operations"] == []
    assert client.get(f"{API}/preview").json()["missing"] == 1
    client.post(f"{API}/make-missing")
    assert [o["title"] for o in client.post(f"{API}/reminders/plan", json=left).json()["operations"]] == [made[1]["title"]]


# --------------------------------------------------------------------------- the switch


def test_switched_off_nothing_is_sent(todoist, world):
    start()
    _flag(False)
    edit(world[0], title="Changed while off")
    calls = len(todoist.calls)
    svc.run_scheduled()
    for method, path in (("get", ""), ("get", "/lists"), ("get", "/preview"), ("post", "/run"), ("post", "/make-missing")):
        assert getattr(client, method)(API + path).status_code == 403
    assert client.post(f"{API}/reminders/plan", json={"tasks": []}).status_code == 403
    assert client.get("/api/microsoft/task_sync").status_code == 403
    assert "bublex_sync_tasks" not in {t["name"] for t in mcp_api._listed_tools()}
    assert mcp_api._call_tool({"name": "bublex_sync_tasks", "arguments": {"dry_run": False}})["isError"]
    assert len(todoist.calls) == calls
    _flag(True)
    svc.run_scheduled()
    assert "Changed while off" in titles(todoist)


def test_mcp_shows_first(todoist, world):
    res = mcp_api._call_tool({"name": "bublex_sync_tasks", "arguments": {}})
    assert not res.get("isError") and "Send offer" in res["content"][0]["text"] and not todoist.writes()
    assert mcp_api._call_tool({"name": "bublex_sync_tasks", "arguments": {"dry_run": False}})["isError"]  # not started


def test_a_damaged_file_is_not_treated_as_empty(world, tmp_path):
    (tmp_path / "connection-tasks.json").write_text("{")
    r = client.get(API)
    assert r.status_code == 500 and "cannot be read" in r.json()["detail"]
