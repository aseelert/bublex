"""Every AI call can be stopped by the user, the model call really ends, and nothing half-written is saved.

The model servers are small real HTTP servers on localhost (no mocks of the HTTP layer), so the tests see what a
real Ollama, Claude or OpenAI-compatible server sees: the connection is closed. Bob Shell is a real child process.
"""
import json
import os
import select
import socket
import stat
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_ai_stop.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.services import agent_service, ai_activity, ai_tasks, bob_shell, ollama_service, text_generation  # noqa: E402
from app.services.ai_activity import AiStopped  # noqa: E402
from app.services.ollama_service import OllamaService  # noqa: E402

init_db()
client = TestClient(app)
WAIT = 5.0  # generous: a stop must be felt in well under a second, the suite may run next to other suites


# --------------------------------------------------------------------------- a model server that can be watched


class ModelServer:
    """Answers like Ollama (``/api/generate``, ``/api/chat``), Claude (``/v1/messages``) and an OpenAI-compatible
    server (``/chat/completions``), slowly. ``gone`` is set when the client closed the connection before the answer
    was complete, which is what makes a real server stop generating."""

    def __init__(self, first_token_after: float = 0.0, answer_after: float = 30.0):
        self.first_token_after = first_token_after  # streamed answers: silence before the first line
        self.answer_after = answer_after  # plain answers: how long the "model" works
        self.gone = threading.Event()
        self.requests: list = []
        self.lines_sent = 0
        outer = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):  # quiet
                pass

            def _client_left(self) -> bool:
                readable, _, _ = select.select([self.connection], [], [], 0)
                if not readable:
                    return False
                try:
                    return self.connection.recv(1, socket.MSG_PEEK) == b""
                except OSError:
                    return True

            def _wait(self, seconds: float) -> bool:
                """Sleep; False when the client left meanwhile."""
                end = time.monotonic() + seconds
                while time.monotonic() < end:
                    if self._client_left():
                        outer.gone.set()
                        return False
                    time.sleep(0.02)
                return True

            def do_POST(self):  # noqa: N802
                body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
                outer.requests.append((self.path, body))
                if self.path == "/api/generate" and body.get("stream"):
                    if not self._wait(outer.first_token_after):
                        return
                    self.send_response(200)
                    self.send_header("Content-Type", "application/x-ndjson")
                    self.send_header("Connection", "close")
                    self.end_headers()
                    try:
                        for i in range(600):  # 30 seconds of "writing"
                            self.wfile.write((json.dumps({"response": f"w{i} ", "done": False}) + "\n").encode())
                            self.wfile.flush()
                            outer.lines_sent += 1
                            if not self._wait(0.05):
                                return
                        self.wfile.write(b'{"response": "", "done": true}\n')
                    except OSError:
                        outer.gone.set()
                    return
                if not self._wait(outer.answer_after):
                    return
                if self.path == "/v1/messages":
                    answer = {"content": [{"type": "text", "text": "from claude"}]}
                elif self.path.endswith("/chat/completions"):
                    answer = {"choices": [{"message": {"content": "from openai"}}]}
                elif self.path == "/api/chat":
                    answer = {"message": {"content": "from ollama chat"}}
                else:
                    answer = {"response": "plain answer"}
                data = json.dumps(answer).encode()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.httpd.daemon_threads = True
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def server():
    made = []

    def make(**kwargs) -> ModelServer:
        made.append(ModelServer(**kwargs))
        return made[-1]

    yield make
    for item in made:
        item.close()


@pytest.fixture
def local_ollama(monkeypatch, server):
    """The local Ollama is the fake server (streams for 30 seconds unless stopped)."""

    def use(**kwargs) -> ModelServer:
        fake = server(**kwargs)
        monkeypatch.setattr(OllamaService, "_get_db_settings", staticmethod(lambda: None))
        monkeypatch.setattr(ollama_service, "OLLAMA_BASE_URL", fake.url)
        monkeypatch.setattr(ollama_service, "OLLAMA_MODEL", "test-model")
        monkeypatch.setattr(text_generation, "external_enabled", lambda: False)
        return fake

    return use


def _route(monkeypatch, kind: str, base_url: str = "", api_key: str = "k"):
    provider = {"id": "p1", "name": {"anthropic": "Claude", "openai": "ChatGPT", "bob": "Bob"}[kind], "kind": kind,
                "base_url": base_url, "model": "model-x", "api_key": api_key, "external": True}
    monkeypatch.setattr(text_generation, "resolve", lambda feature: text_generation.Route(provider, None, provider["name"]))
    return provider


class Run:
    """Runs ``fn`` in a thread and keeps its result or its exception."""

    def __init__(self, fn):
        self.result, self.error = None, None

        def work():
            try:
                self.result = fn()
            except BaseException as exc:  # noqa: BLE001 - the test looks at it
                self.error = exc

        self.thread = threading.Thread(target=work, daemon=True)
        self.thread.start()

    def join(self, timeout: float = WAIT) -> "Run":
        self.thread.join(timeout)
        assert not self.thread.is_alive(), "the call did not end after the stop"
        return self


def _running(feature=None, timeout: float = WAIT) -> dict:
    """The running model request (of ``feature``), as soon as it shows up in the activity."""
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        for entry in ai_activity.snapshot()["active"]:
            if entry["kind"] == "generate" and (feature is None or entry["feature"] == feature):
                return entry
        time.sleep(0.01)
    raise AssertionError(f"no running model request for {feature}")


def _until(condition, timeout: float = WAIT) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if condition():
            return True
        time.sleep(0.01)
    return False


@pytest.fixture(autouse=True)
def _nothing_left_running():
    yield
    ai_activity.cancel(everything=True)
    assert _until(lambda: not [e for e in ai_activity.snapshot()["active"] if e["kind"] == "generate"])


# --------------------------------------------------------------------------- ids and flags


def test_every_request_has_an_id_and_says_whether_it_can_be_stopped():
    with ai_activity.track("generate", feature="summary", provider="Ollama") as writing, ai_activity.track("embed") as embedding:
        active = {e["id"]: e for e in ai_activity.snapshot()["active"]}
        assert active[writing.id]["stoppable"] is True and active[embedding.id]["stoppable"] is False
        assert active[writing.id]["stopping"] is False and writing.stopped is False
        assert ai_tasks.stop_id(active[writing.id]) == f"call:{writing.id}" and ai_tasks.stop_id(active[embedding.id]) is None
        assert ai_activity.cancel(activity_id=embedding.id) == []  # an embedding is not stopped on its own
        assert [e["id"] for e in ai_activity.cancel(activity_id=writing.id)] == [writing.id]
        assert writing.stopped and ai_activity.snapshot()["active"][0]["stopping"] in (True, False)
        with pytest.raises(AiStopped) as stopped:
            writing.check()
        assert str(stopped.value) == "Stopped by you. Nothing was saved."


def test_a_stopped_scope_starts_no_further_model_call():
    with ai_activity.scope("req-1") as scope:
        with ai_activity.track("generate"):
            assert [e["title"] for e in ai_activity.cancel(request_id="req-1")] == ["Writing"]
        with pytest.raises(AiStopped):  # the next step of the same request (classify, then answer) never starts
            with ai_activity.track("generate"):
                pytest.fail("a model call started after the stop")
        assert scope.interrupted is True
        with ai_activity.track("embed"):  # embeddings are not model answers; they are not what was stopped
            pass
    with ai_activity.track("generate"):  # another request is not affected
        pass


# --------------------------------------------------------------------------- local Ollama


def test_ollama_stop_while_streaming_closes_the_stream(local_ollama):
    fake = local_ollama()
    run = Run(lambda: text_generation.complete("Write a long text", feature="summary"))
    entry = _running("summary")
    assert _until(lambda: fake.requests)  # the request reached the model server
    assert _until(lambda: fake.lines_sent >= 3), "the fake model never started writing"
    assert fake.requests[0][1]["stream"] is True  # the plain call uses the streaming API too, so it can be cut
    started = time.monotonic()
    assert ai_tasks.stop(None, f"call:{entry['id']}") == ["Note summary · Ollama"]
    run.join()
    assert isinstance(run.error, AiStopped) and run.result is None  # no partial text comes back
    assert time.monotonic() - started < 2
    assert fake.gone.wait(WAIT), "Ollama still had the connection: it would go on generating"
    sent = fake.lines_sent
    time.sleep(0.3)
    assert fake.lines_sent == sent  # and it really stopped writing


def test_ollama_stop_before_the_first_token(local_ollama):
    fake = local_ollama(first_token_after=30)  # the model is still loading / reading the prompt
    run = Run(lambda: "".join(text_generation.complete_stream("Hello", feature="chat")))
    entry = _running("chat")
    assert _until(lambda: fake.requests)
    ai_activity.cancel(activity_id=entry["id"])
    run.join()
    assert isinstance(run.error, AiStopped) and fake.lines_sent == 0
    assert fake.gone.wait(WAIT)


def test_ollama_plain_requests_are_stopped_too(local_ollama):
    """Playbooks, the account brief (``think: false``) and structured output use one plain request: closing the
    connection ends it."""
    from app.services import playbooks

    fake = local_ollama()
    for call in (lambda: playbooks.generate("Brief", feature="account_brief"),
                 lambda: OllamaService().generate_json("Extract", {"type": "object"})):
        fake.gone.clear()
        run = Run(call)
        entry = _running()
        assert _until(lambda: fake.requests)
        ai_activity.cancel(activity_id=entry["id"])
        run.join()
        assert isinstance(run.error, AiStopped)
        assert fake.gone.wait(WAIT)
        fake.requests.clear()


def test_closing_the_stream_generator_stops_ollama(local_ollama):
    """The browser dropped a streamed answer: the generator is closed, the connection with it."""
    fake = local_ollama()
    pieces = text_generation.complete_stream("Hello", feature="chat")
    assert next(pieces).startswith("w0")
    pieces.close()
    assert fake.gone.wait(WAIT)
    assert ai_activity.snapshot()["active"] == []


# --------------------------------------------------------------------------- Claude, OpenAI-compatible, Bob


@pytest.mark.parametrize("kind,path", [("anthropic", "/v1/messages"), ("openai", "/chat/completions")])
def test_provider_stop_before_the_answer_closes_the_connection(monkeypatch, server, kind, path):
    fake = server()
    _route(monkeypatch, kind, fake.url)
    run = Run(lambda: text_generation.complete("Rewrite this", feature="rewrite"))
    entry = _running("rewrite")
    assert entry["provider"] in ("Claude", "ChatGPT") and entry["stoppable"] is True
    assert _until(lambda: fake.requests) and fake.requests[0][0] == path
    started = time.monotonic()
    ai_activity.cancel(activity_id=entry["id"])
    run.join()
    assert isinstance(run.error, AiStopped), run.error  # not a TextGenerationError ("could not use Claude")
    assert time.monotonic() - started < 2
    assert fake.gone.wait(WAIT), "the provider still had the connection"


@pytest.mark.parametrize("kind", ["anthropic", "openai"])
def test_provider_answers_normally_when_nobody_stops(monkeypatch, server, kind):
    fake = server(answer_after=0.05)
    _route(monkeypatch, kind, fake.url)
    assert text_generation.complete("Hello", feature="rewrite") == ("from claude" if kind == "anthropic" else "from openai")
    assert not fake.gone.is_set()


def test_bob_stop_kills_the_process(monkeypatch, tmp_path):
    pid_file = tmp_path / "bob.pid"
    script = tmp_path / "bob"
    script.write_text(f"#!/bin/sh\necho $$ > {pid_file}\nsleep 60 &\nwait\n")
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setattr(bob_shell, "find_bob", lambda: str(script))
    monkeypatch.setattr(agent_service, "bob_workspace", lambda: None)
    monkeypatch.setenv("BUBLEX_BOB_WORKSPACE", str(tmp_path / "ws"))
    _route(monkeypatch, "bob")
    run = Run(lambda: text_generation.complete("Write minutes", feature="meeting_summary"))
    entry = _running("meeting_summary")
    assert _until(pid_file.exists) and _until(lambda: pid_file.read_text().strip().isdigit())
    pid = int(pid_file.read_text())
    ai_activity.cancel(activity_id=entry["id"])
    run.join()
    assert isinstance(run.error, AiStopped), run.error

    def dead() -> bool:
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return True
        return False

    assert _until(dead), "the Bob process is still running"


def test_bubbler_turn_is_stopped_through_the_activity(server):
    """The plain Bubbler API has no stream to close: the X on the indicator stops its model request all the same."""
    fake = server()
    provider = {"id": "local-ollama", "name": "Local Ollama", "kind": "ollama", "base_url": fake.url, "model": "m", "external": False}
    db = SessionLocal()
    try:
        run = Run(lambda: agent_service.run(db, provider, [{"role": "user", "content": "hi"}]))
        entry = _running("bubbler")
        assert _until(lambda: fake.requests)
        ai_activity.cancel(activity_id=entry["id"])
        run.join()
        assert run.error is None and run.result["status"] == "stopped" and run.result["answer"] == "Response stopped."
        assert fake.gone.wait(WAIT)
    finally:
        db.close()


# --------------------------------------------------------------------------- the API


def _account_with_activity() -> int:
    account = client.post("/api/accounts", json={"name": f"Acme Retail {time.monotonic_ns()}"}).json()["id"]
    return client.post("/api/action-items", json={"title": "Send the offer", "account_id": account}).json()["id"]


def test_stop_endpoint_ends_the_request_with_a_clear_answer(local_ollama):
    fake = local_ollama()
    item = _account_with_activity()
    run = Run(lambda: client.post(f"/api/action-items/{item}/summarize"))
    entry = _running("activity_summary")
    assert _until(lambda: fake.requests)  # the request reached the model server
    activity = client.get("/api/index/activity").json()
    listed = next(e for e in activity["ollama"]["active"] if e["id"] == entry["id"])
    assert listed["stoppable"] is True and listed["stop_id"] == f"call:{entry['id']}"
    assert {"id": f"call:{entry['id']}", "title": "Activity summary · Ollama", "kind": "call"} in activity["tasks"]
    assert "Activity summary · Ollama" in activity["stoppable"]
    assert client.post("/api/index/activity/stop", json={"id": f"call:{entry['id']}"}).json() == {"stopped": ["Activity summary · Ollama"]}
    response = run.join().result
    # the route turns every failure into a 500 with its text; a stop is answered as a stop, not as a failure
    assert response.status_code == 499
    assert response.json() == {"error": "ai_stopped", "detail": "Stopped by you. Nothing was saved.", "message": "Stopped by you. Nothing was saved."}
    assert fake.gone.wait(WAIT)
    assert client.post("/api/index/activity/stop", json={"id": f"call:{entry['id']}"}).json() == {"stopped": []}  # already over
    assert client.post("/api/index/activity/stop", json={"id": "nonsense"}).status_code == 422


def test_stop_by_request_id_and_stop_everything(local_ollama):
    fake = local_ollama()
    body = {"content": "We met Alex Morgan at Bluefield Energy about the renewal.", "max_length": 60}
    run = Run(lambda: client.post("/api/ai/generate-title", json=body, headers={"X-AI-Request-Id": "browser-req-7"}))
    _running("title")
    assert _until(lambda: fake.requests)  # the request reached the model server
    assert client.post("/api/index/activity/stop", json={"request_id": "another"}).json() == {"stopped": []}
    assert client.post("/api/index/activity/stop", json={"request_id": "browser-req-7"}).json() == {"stopped": ["Note title · Ollama"]}
    response = run.join().result
    assert response.status_code == 499 and response.json()["error"] == "ai_stopped"
    assert fake.gone.wait(WAIT)

    fake.gone.clear()
    # forget the first request: otherwise the wait below is over at once, the stop comes while the second request is
    # still connecting, and the model server never sees a connection that could be closed (failed under load)
    fake.requests.clear()
    run = Run(lambda: client.post("/api/ai/generate-title", json=body))
    _running("title")
    assert _until(lambda: fake.requests)  # the request reached the model server
    assert "Note title · Ollama" in client.post("/api/index/activity/stop").json()["stopped"]  # no body: everything
    assert run.join().result.status_code == 499
    assert fake.gone.wait(WAIT)


def test_streamed_answer_ends_with_a_stopped_event(local_ollama):
    local_ollama()
    account = client.post("/api/accounts", json={"name": f"Harbor Insurance {time.monotonic_ns()}"}).json()["id"]
    note = client.post(f"/api/accounts/{account}/notes", json={"title": "Kickoff", "content": "We agreed on the pilot."}).json()["id"]
    run = Run(lambda: client.post("/api/ai/summarize-note/stream", json={"note_id": note, "account_id": account}))
    entry = _running("summary")
    client.post("/api/index/activity/stop", json={"id": f"call:{entry['id']}"})
    response = run.join().result
    blocks = [b for b in response.text.strip().split("\n\n") if b]
    name, data = blocks[-1].split("\n", 1)
    assert name == "event: error"
    assert json.loads(data.removeprefix("data: ")) == {"detail": "Stopped by you. Nothing was saved.", "status": 499, "error": "ai_stopped"}
    assert not any(b.startswith("event: done") for b in blocks)


def test_nothing_is_saved_after_a_stop(local_ollama):
    """Code that treats a failed model call as "use a fallback and save" must not save after a stop: the commit of
    a request or job whose model call was cut off is refused."""
    local_ollama()
    name = f"Half written {time.monotonic_ns()}"

    def work():
        db = SessionLocal()
        try:
            with ai_activity.scope("req-save"):
                account = Account(name=name)
                db.add(account)
                db.flush()
                try:
                    text = OllamaService().chat("Describe the account")
                except Exception:  # noqa: BLE001 - the kind of handler that would hide the stop
                    text = "fallback text"
                account.description = text
                db.commit()
        finally:
            db.close()

    run = Run(work)
    _running()
    assert ai_activity.cancel(request_id="req-save")
    run.join()
    assert isinstance(run.error, AiStopped)
    check = SessionLocal()
    try:
        assert check.query(Account).filter(Account.name == name).count() == 0
    finally:
        check.close()


def test_a_request_that_was_not_stopped_saves_as_before():
    db = SessionLocal()
    try:
        with ai_activity.scope("req-ok"):
            with ai_activity.track("generate"):
                pass
            db.add(Account(name=f"Saved {time.monotonic_ns()}"))
            db.commit()
    finally:
        db.close()


# --------------------------------------------------------------------------- the browser goes away


def test_a_dropped_request_stops_its_model_call_but_a_finished_one_does_not():
    import anyio

    from app.middleware.ai_scope import AiScopeMiddleware

    seen = {}

    async def run_case(disconnect_after: float, answer_first: bool):
        async def inner(scope, receive, send):
            seen["scope"] = ai_activity.current_scope()
            assert (await receive())["type"] == "http.request"
            if answer_first:
                await send({"type": "http.response.start", "status": 200, "headers": []})
                await send({"type": "http.response.body", "body": b"{}"})
            await anyio.sleep(disconnect_after + 0.2)  # the route is still busy (a model call, a background task)

        sent = []
        calls = {"n": 0}

        async def receive():
            calls["n"] += 1
            if calls["n"] == 1:
                return {"type": "http.request", "body": b"{}", "more_body": False}
            await anyio.sleep(disconnect_after)
            return {"type": "http.disconnect"}

        async def send(message):
            sent.append(message)

        scope = {"type": "http", "path": "/api/ai/rewrite-note", "method": "POST",
                 "headers": [(b"content-type", b"application/json"), (b"x-ai-request-id", b"tab-1")]}
        await AiScopeMiddleware(inner)(scope, receive, send)
        return sent

    anyio.run(run_case, 0.05, False)
    assert seen["scope"].id == "tab-1" and seen["scope"].event.is_set()  # the caller left: the model call is stopped
    anyio.run(run_case, 0.05, True)
    assert not seen["scope"].event.is_set()  # the answer was complete: what runs afterwards is left alone
    assert ai_activity.current_scope() is None


def test_uploads_are_not_buffered_by_the_scope():
    from starlette.datastructures import Headers

    from app.middleware.ai_scope import _watchable

    assert _watchable(Headers({"content-type": "application/json", "content-length": "20"}))
    assert not _watchable(Headers({"content-type": "multipart/form-data; boundary=x", "content-length": "20"}))
    assert not _watchable(Headers({"content-type": "application/json", "content-length": str(50 * 1024 * 1024)}))


# --------------------------------------------------------------------------- jobs


def test_the_reembed_job_can_be_stopped(monkeypatch):
    from app.api import notes as notes_api
    from app.services import reindex_job

    account = client.post("/api/accounts", json={"name": f"Bluefield Energy {time.monotonic_ns()}"}).json()["id"]
    for i in range(3):
        client.post(f"/api/accounts/{account}/notes", json={"title": f"Reindex {i}", "content": "text"})
    done = []

    def slow_upsert(note, account):
        if not threading.current_thread().name.startswith("reembed-"):
            return  # the background embedding queue may call it too; only the job's calls count
        done.append(note.id)
        if len(done) == 1:
            activity = client.get("/api/index/activity").json()
            assert {"id": "job:reindex", "title": "Re-embedding", "kind": "job"} in activity["tasks"]
            assert client.post("/api/index/activity/stop", json={"id": "job:reindex"}).json() == {"stopped": ["Re-embedding"]}

    monkeypatch.setattr(notes_api, "_upsert_note_embedding", slow_upsert)
    reindex_job.start_reembed(SessionLocal)
    assert reindex_job.wait(30)
    status = reindex_job.get_status()
    assert status["status"] == "stopped" and status["processed"] == 1 and status["total"] >= 3 and len(done) == 1
    assert reindex_job.stop() is False  # nothing runs any more
    assert client.get("/api/index/activity").json()["reembed_job"]["status"] == "stopped"


def test_notes_waiting_for_the_index_can_be_dropped_from_the_queue():
    from app.services.embedding_queue import EmbeddingQueue

    queue = EmbeddingQueue(indexer=lambda note, account: None, autostart=False)
    queue.enqueue([1, 2, 3])
    assert queue.stats()["queued"] == 3
    assert queue.clear_waiting() == 3 and queue.stats()["queued"] == 0 and queue.stats()["retrying"] == 0
    assert queue.clear_waiting() == 0
    queue.enqueue([2])  # the same note can be queued again later
    assert queue.stats()["queued"] == 1


def test_a_job_model_call_is_stopped_with_its_job(local_ollama, monkeypatch):
    from app.services import goal_matching

    fake = local_ollama()
    stopped = []
    monkeypatch.setattr(goal_matching, "stop_scan", lambda: stopped.append("scan") or ai_activity.cancel(job=goal_matching.JOB) != [])

    def job():
        with ai_activity.scope(job=goal_matching.JOB):
            return text_generation.complete("Does this note match a goal?", feature="goal_match")

    run = Run(job)
    entry = _running("goal_match")
    assert _until(lambda: fake.requests)  # the request reached the model server
    assert entry["job"] == "goal_check" and ai_tasks.stop_id(entry) == "job:goal_check"
    assert not any(t["id"].startswith("call:") for t in ai_tasks.tasks())  # listed as its job, not twice
    assert ai_tasks.stop(None, f"call:{entry['id']}") == ["Goals · Ollama"] and stopped == ["scan"]
    run.join()
    assert isinstance(run.error, AiStopped) and fake.gone.wait(WAIT)


# --------------------------------------------------------------------------- MCP


def _mcp(name: str, arguments: dict) -> dict:
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def test_mcp_lists_the_tasks_and_stops_one(local_ollama):
    fake = local_ollama()
    run = Run(lambda: text_generation.complete("Write", feature="rewrite"))
    entry = _running("rewrite")
    assert _until(lambda: fake.requests)  # the request reached the model server
    activity = _mcp("bublex_get_ai_activity", {})["structuredContent"]
    listed = next(e for e in activity["ollama"]["active"] if e["id"] == entry["id"])
    assert listed["stoppable"] is True and listed["stop_id"] == f"call:{entry['id']}"
    assert {"id": f"call:{entry['id']}", "title": "Rewrite · Ollama", "kind": "call"} in activity["tasks"]
    refused = _mcp("bublex_stop_ai_task", {})
    assert refused["isError"] is True and "all=true" in refused["content"][0]["text"]
    assert _mcp("bublex_stop_ai_task", {"id": "what"})["isError"] is True
    out = _mcp("bublex_stop_ai_task", {"id": f"call:{entry['id']}"})["structuredContent"]
    assert out["stopped"] == ["Rewrite · Ollama"] and out["note"] is None
    run.join()
    assert isinstance(run.error, AiStopped) and fake.gone.wait(WAIT)
    again = _mcp("bublex_stop_ai_task", {"id": f"call:{entry['id']}"})["structuredContent"]
    assert again["stopped"] == [] and "already ended" in again["note"]
    assert _mcp("bublex_stop_ai_task", {"all": True})["structuredContent"]["stopped"] is not None


def test_the_stop_tool_is_a_write_tool():
    from app.api.mcp import TOOLS, _tool_kind

    assert _tool_kind("bublex_stop_ai_task") == "write" and _tool_kind("bublex_get_ai_activity") == "read"
    tool = next(t for t in TOOLS if t["name"] == "bublex_stop_ai_task")
    assert set(tool["inputSchema"]["properties"]) == {"id", "all"}
