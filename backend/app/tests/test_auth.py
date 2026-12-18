"""Login: when it is required, the password, sessions, script tokens, recovery and the reset paths."""
import json
from pathlib import Path
import os
import sys
import tempfile

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_auth.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import auth_cli, config, features, frontend_static  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import auth_service as auth  # noqa: E402
from app.services import mcp_token  # noqa: E402

init_db()

PASSWORD = "correct horse battery"
OTHER = "another long password"


@pytest.fixture
def store(tmp_path, monkeypatch):
    """A private login file and data folder; BUBLEX_LOGIN is 'auto' (the conftest default for all other tests is off)."""
    monkeypatch.setenv("BUBLEX_AUTH_DB", str(tmp_path / "login" / "auth.db"))
    monkeypatch.delenv("BUBLEX_LOGIN", raising=False)
    monkeypatch.setattr(config, "DATA_DIR", tmp_path / "data")
    (tmp_path / "data").mkdir()
    auth.forget_cache()
    auth.limiter.clear()
    yield tmp_path
    auth.forget_cache()
    auth.limiter.clear()


@pytest.fixture
def remote(store):
    """A browser on another computer: the test client's address is not loopback."""
    client = TestClient(app, follow_redirects=False)
    client.no_mcp_token = True
    return client


@pytest.fixture
def local(store, monkeypatch):
    """A browser on this computer."""
    monkeypatch.setattr(auth, "is_loopback", lambda host: True)   # the test client reports no peer address
    client = TestClient(app, base_url="http://localhost:8000", follow_redirects=False)
    client.no_mcp_token = True
    return client


def _setup_code(store) -> str:
    return (store / "login" / "setup-code.txt").read_text().strip()


def _set_up(client, store, password=PASSWORD):
    assert client.get("/api/auth/status").json()["setup_needed"] is True
    response = client.post("/api/auth/setup", json={"setup_code": _setup_code(store), "password": password})
    assert response.status_code == 200, response.text
    return response


# ----------------------------------------------------------------------------- rules without the API

def test_password_hash_and_rules(store):
    hashed = auth.hash_password(PASSWORD)
    assert hashed.startswith("scrypt$15$8$3$") and PASSWORD not in hashed
    assert auth.verify_hash(PASSWORD, hashed) and not auth.verify_hash(PASSWORD + "x", hashed)
    assert auth.hash_password(PASSWORD) != hashed  # a new salt every time
    for bad in ("", "garbage", "scrypt$99$8$3$AAAA$AAAA", None):
        assert not auth.verify_hash(PASSWORD, bad)
    with pytest.raises(auth.AuthError):
        auth.validate_password("short")
    with pytest.raises(auth.AuthError):
        auth.validate_password("x" * 300)


def test_when_a_login_is_required(store, monkeypatch):
    here = {"host": "localhost:8000"}
    assert auth.required_for("127.0.0.1", here) == (False, None)
    assert auth.required_for("::1", {"host": "[::1]:8000"}) == (False, None)
    assert auth.required_for("::ffff:127.0.0.1", here) == (False, None)
    assert auth.required_for("192.168.1.20", here) == (True, "remote")
    assert auth.required_for(None, here) == (True, "remote")
    assert auth.required_for("127.0.0.1", {"host": "nas.example"}) == (True, "remote")
    for header in auth.FORWARD_HEADERS:
        assert auth.required_for("127.0.0.1", {**here, header: "1.2.3.4"}) == (True, "remote"), header
    auth.set_password(PASSWORD)
    auth.set_switch(True)
    assert auth.required_for("127.0.0.1", here) == (True, "switch")
    monkeypatch.setenv("BUBLEX_LOGIN", "off")
    assert auth.required_for("192.168.1.20", here) == (False, None)
    monkeypatch.setenv("BUBLEX_LOGIN", "required")
    assert auth.required_for("127.0.0.1", here) == (True, "env")


def test_switch_needs_a_password(store):
    with pytest.raises(auth.AuthError):
        auth.set_switch(True)
    assert auth.switch_on() is False


def test_sessions_expire_and_kinds_are_not_interchangeable(store, monkeypatch):
    now = [1_000_000.0]
    monkeypatch.setattr(auth, "_now", lambda: now[0])
    session = auth.create_session("Browser", "10.0.0.1")
    script = auth.create_api_token("backup script")
    assert script.startswith("bbx_")
    assert auth.request_authenticated(f"{auth.COOKIE_NAME}={session}", None)
    assert auth.request_authenticated(None, f"Bearer {script}")
    assert not auth.request_authenticated(None, f"Bearer {session}")           # a session only counts as the cookie
    assert not auth.request_authenticated(f"{auth.COOKIE_NAME}={script}", None)  # a script token only as the header
    assert not auth.request_authenticated("other=1", "Basic abc")
    stored = open(auth.db_path(), "rb").read()
    assert session.encode() not in stored and script.encode() not in stored    # only hashes are stored
    now[0] += auth.SESSION_IDLE_SECONDS + 1
    auth.forget_cache()
    assert not auth.request_authenticated(f"{auth.COOKIE_NAME}={session}", None)
    assert auth.request_authenticated(None, f"Bearer {script}")                # script tokens do not expire
    assert auth.list_sessions("session") == []


def test_session_ends_at_the_latest_after_the_maximum(store, monkeypatch):
    now = [2_000_000.0]
    monkeypatch.setattr(auth, "_now", lambda: now[0])
    session = auth.create_session()
    for _ in range(8):                                   # used every 25 days: never idle, still ends
        now[0] += 25 * 86400
        auth.forget_cache()
        alive = auth.request_authenticated(f"{auth.COOKIE_NAME}={session}", None)
    assert not alive


def test_recovery_codes_work_once(store):
    auth.set_password(PASSWORD)
    codes = auth.new_recovery_codes()
    assert len(codes) == auth.RECOVERY_CODE_COUNT == len(set(codes)) and auth.recovery_codes_left() == 8
    assert auth.use_recovery_code(codes[0].lower().replace("-", " "))          # typed sloppily
    assert not auth.use_recovery_code(codes[0])
    assert not auth.use_recovery_code("AAAAA-AAAAA") and not auth.use_recovery_code("")
    assert auth.recovery_codes_left() == 7
    fresh = auth.new_recovery_codes()
    assert not auth.use_recovery_code(codes[1]) and auth.use_recovery_code(fresh[0])


def test_limiter_slows_down_and_recovers(store, monkeypatch):
    now = [5_000.0]
    monkeypatch.setattr(auth, "_now", lambda: now[0])
    limiter = auth.Limiter()
    for _ in range(4):
        limiter.failed("1.1.1.1")
    assert limiter.retry_after("1.1.1.1") == 0
    limiter.failed("1.1.1.1")
    assert limiter.retry_after("1.1.1.1") == 30 and limiter.retry_after("2.2.2.2") == 0
    limiter.failed("1.1.1.1")
    assert limiter.retry_after("1.1.1.1") == 60
    now[0] += 61
    assert limiter.retry_after("1.1.1.1") == 0
    limiter.succeeded("1.1.1.1")
    limiter.failed("1.1.1.1")
    assert limiter.retry_after("1.1.1.1") == 0
    for index in range(40):                                # many addresses: everyone waits a little
        limiter.failed(f"9.9.9.{index}")
    assert limiter.retry_after("3.3.3.3") == 60
    now[0] += auth.Limiter.WINDOW + 1
    assert limiter.retry_after("3.3.3.3") == 0


def test_local_helper_token(store):
    assert not auth.check_local_token("bbl_guess")
    token = auth.ensure_local_token()
    assert token.startswith("bbl_") and auth.ensure_local_token() == token
    path = store / "login" / "local-api.token"
    assert oct(path.stat().st_mode & 0o777) == "0o600"
    assert auth.request_authenticated(None, f"Bearer {token}") and not auth.check_local_token(token + "x")


def test_login_file_is_private_and_not_created_by_reading(store):
    assert auth.password_set() is False and auth.switch_on() is False and auth.recovery_codes_left() == 0
    assert not auth.db_path().exists()
    auth.set_password(PASSWORD)
    assert oct(auth.db_path().stat().st_mode & 0o777) == "0o600"


# ----------------------------------------------------------------------------- from another computer

def test_everything_is_closed_until_setup(remote, store):
    status = remote.get("/api/auth/status").json()
    assert status["login_required"] and status["reason"] == "remote" and status["setup_needed"] and not status["authenticated"]
    assert status["switch_on"] is None and status["recovery_codes_left"] is None      # no details for a stranger
    for path in ("/api/accounts", "/api/notes", "/docs", "/openapi.json", "/redoc", "/api/sqlite/tables", "/api/debug/logs",
                 "/api/mcp-settings", "/api/admin/version", "/api/auth/sessions", "/api/auth/tokens", "/"):
        response = remote.get(path)
        assert response.status_code == 401, path
        assert response.json() == {"detail": "Login required.", "code": "login_required"}, path
    assert remote.post("/api/accounts", json={"name": "Acme Retail"}).status_code == 401
    assert remote.post("/api/auth/password", json={"password": PASSWORD}).status_code == 401   # not without the setup code
    assert remote.get("/health").json() == {"status": "healthy"}


def test_setup_with_the_code_then_login_logout(remote, store):
    assert remote.get("/api/auth/status").json()["setup_needed"]
    assert remote.post("/api/auth/setup", json={"setup_code": "AAAA-AAAA-AAAA", "password": PASSWORD}).status_code == 401
    assert remote.post("/api/auth/setup", json={"setup_code": _setup_code(store), "password": "short"}).status_code == 400
    assert not auth.password_set()
    done = _set_up(remote, store)
    body = done.json()
    assert body["authenticated"] and len(body["recovery_codes"]) == 8 and body["recovery_codes_left"] == 8
    cookie = done.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie and "path=/" in cookie and "secure" not in cookie
    assert not (store / "login" / "setup-code.txt").exists()
    assert remote.get("/api/accounts").status_code == 200
    assert remote.post("/api/auth/setup", json={"setup_code": "x", "password": PASSWORD}).status_code == 409

    assert remote.post("/api/auth/logout").json() == {"authenticated": False}
    assert remote.get("/api/accounts").status_code == 401
    assert remote.post("/api/auth/login", json={"password": "wrong password!!"}).status_code == 401
    assert remote.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200
    assert remote.get("/api/accounts").status_code == 200
    sessions = remote.get("/api/auth/sessions").json()["sessions"]
    assert len(sessions) == 1 and sessions[0]["current"] is True


def test_cookie_is_secure_behind_https(remote, store):
    _set_up(remote, store)
    response = remote.post("/api/auth/login", json={"password": PASSWORD}, headers={"X-Forwarded-Proto": "https"})
    assert "secure" in response.headers["set-cookie"].lower()


def test_wrong_passwords_are_slowed_down(remote, store):
    _set_up(remote, store)
    remote.post("/api/auth/logout")
    for _ in range(5):
        assert remote.post("/api/auth/login", json={"password": "wrong password!!"}).status_code == 401
    blocked = remote.post("/api/auth/login", json={"password": PASSWORD})
    assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) > 0
    assert remote.get("/api/auth/status").json()["retry_after"] > 0
    auth.limiter.clear()
    assert remote.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200


def test_recover_with_a_code(remote, store):
    codes = _set_up(remote, store).json()["recovery_codes"]
    other = TestClient(app, follow_redirects=False)
    assert other.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200
    stranger = TestClient(app, follow_redirects=False)
    assert stranger.post("/api/auth/recover", json={"recovery_code": "AAAAA-AAAAA", "password": OTHER}).status_code == 401
    assert stranger.post("/api/auth/recover", json={"recovery_code": codes[0], "password": "short"}).status_code == 400
    assert auth.recovery_codes_left() == 8                                     # a bad new password does not burn the code
    assert stranger.post("/api/auth/recover", json={"recovery_code": codes[0], "password": OTHER}).status_code == 200
    assert stranger.get("/api/accounts").status_code == 200
    assert other.get("/api/accounts").status_code == 401                       # every other session ended
    assert stranger.post("/api/auth/recover", json={"recovery_code": codes[0], "password": PASSWORD}).status_code == 401
    assert auth.verify_password(OTHER) and not auth.verify_password(PASSWORD)


def test_change_password_needs_the_current_one(remote, store):
    _set_up(remote, store)
    second = TestClient(app, follow_redirects=False)
    second.post("/api/auth/login", json={"password": PASSWORD})
    assert remote.post("/api/auth/password", json={"password": OTHER}).status_code == 401
    assert remote.post("/api/auth/password", json={"current_password": "nope nope nope", "password": OTHER}).status_code == 401
    changed = remote.post("/api/auth/password", json={"current_password": PASSWORD, "password": OTHER})
    assert changed.status_code == 200 and "recovery_codes" not in changed.json()
    assert remote.get("/api/accounts").status_code == 200                      # this session stays
    assert second.get("/api/accounts").status_code == 401                      # the others end


def test_script_tokens(remote, store):
    _set_up(remote, store)
    assert remote.post("/api/auth/tokens", json={"name": "nightly export", "password": "wrong password!!"}).status_code == 401
    assert remote.post("/api/auth/tokens", json={"name": "  ", "password": PASSWORD}).status_code == 400
    created = remote.post("/api/auth/tokens", json={"name": "nightly export", "password": PASSWORD})
    assert created.status_code == 201
    token = created.json()["token"]
    listed = remote.get("/api/auth/tokens").json()["tokens"]
    assert [t["name"] for t in listed] == ["nightly export"] and token not in json.dumps(listed)
    script = TestClient(app, follow_redirects=False)
    assert script.get("/api/accounts").status_code == 401
    assert script.get("/api/accounts", headers={"Authorization": f"Bearer {token}"}).status_code == 200
    assert script.get("/api/accounts", headers={"Authorization": "Bearer bbx_guess"}).status_code == 401
    assert remote.delete(f"/api/auth/tokens/{listed[0]['id']}").status_code == 200
    assert script.get("/api/accounts", headers={"Authorization": f"Bearer {token}"}).status_code == 401
    assert remote.delete("/api/auth/tokens/999").status_code == 404


def test_setup_page_is_told_where_the_code_is_but_never_the_code(remote, store, monkeypatch):
    status = remote.get("/api/auth/status").json()
    code = auth.ensure_setup_code(announce=False)
    assert status["setup_needed"] and code and code not in json.dumps(status)
    assert status["setup_code_command"].startswith("cat ") and "setup-code.txt" in status["setup_code_command"]
    assert status["setup_code_path"].endswith("setup-code.txt") and status["setup_code_in_container"] is False
    with monkeypatch.context() as patch:
        patch.setattr(auth, "db_path", lambda: Path.home() / ".bublex" / "auth.db")
        assert auth.setup_code_command() == "cat ~/.bublex/setup-code.txt"          # no user name for a stranger to read
        assert auth.setup_code_path() == "~/.bublex/setup-code.txt"
        patch.setattr(auth, "db_path", lambda: Path.home() / "My Notes" / "auth.db")
        assert auth.setup_code_command() == "cat ~/'My Notes/setup-code.txt'"
        patch.setattr(auth, "db_path", lambda: Path("/data/config/auth.db"))
        assert auth.setup_code_command() == "cat /data/config/setup-code.txt"
        from app import container
        patch.setattr(container, "PODMAN_MARKER", store / "containerenv")     # not there: Docker
        patch.setenv("BUBLEX_INSTALL", "docker")
        assert auth.setup_code_command() == "docker compose exec bublex cat /data/config/setup-code.txt"
        (store / "containerenv").write_text("engine=\"podman-5.8.2\"\n")
        assert auth.setup_code_command() == "podman compose exec bublex cat /data/config/setup-code.txt"   # #103
        (store / "containerenv").unlink()
        assert auth.setup_code_path() == "/data/config/setup-code.txt"               # the path inside the container
        patch.setenv("HOME", "/data/config")                                         # as in the image
        assert auth.setup_code_path() == "/data/config/setup-code.txt"
    with monkeypatch.context() as patch:
        patch.setenv("BUBLEX_INSTALL", "docker")
        assert remote.get("/api/auth/status").json()["setup_code_in_container"] is True
    _set_up(remote, store)
    after = remote.get("/api/auth/status").json()
    assert after["setup_code_command"] is None and after["setup_code_path"] is None and after["setup_code_in_container"] is None


def test_a_script_token_can_sign_itself_out(remote, store):
    """The Mac app gives its token back when it signs out: logout with the token as bearer ends that token only."""
    _set_up(remote, store)
    mac = remote.post("/api/auth/tokens", json={"name": "Mac app (Work MacBook)", "password": PASSWORD}).json()["token"]
    other = remote.post("/api/auth/tokens", json={"name": "nightly export", "password": PASSWORD}).json()["token"]
    program = TestClient(app, follow_redirects=False)
    assert program.post("/api/auth/logout", headers={"Authorization": f"Bearer {mac}"}).json() == {"authenticated": False}
    assert program.get("/api/accounts", headers={"Authorization": f"Bearer {mac}"}).status_code == 401
    assert program.get("/api/accounts", headers={"Authorization": f"Bearer {other}"}).status_code == 200
    assert [t["name"] for t in remote.get("/api/auth/tokens").json()["tokens"]] == ["nightly export"]
    assert remote.get("/api/accounts").status_code == 200            # the browser session is untouched
    # a token that is not known, and a request without any login, end nothing
    assert program.post("/api/auth/logout", headers={"Authorization": "Bearer bbx_guess"}).status_code == 200
    assert program.post("/api/auth/logout").status_code == 200
    assert remote.get("/api/accounts").status_code == 200
    assert program.get("/api/accounts", headers={"Authorization": f"Bearer {other}"}).status_code == 200


def test_sessions_can_be_ended(remote, store):
    _set_up(remote, store)
    second = TestClient(app, follow_redirects=False)
    second.post("/api/auth/login", json={"password": PASSWORD})
    rows = remote.get("/api/auth/sessions").json()["sessions"]
    assert len(rows) == 2
    target = next(r for r in rows if not r["current"])
    assert remote.delete(f"/api/auth/sessions/{target['id']}").status_code == 200
    assert second.get("/api/accounts").status_code == 401
    third = TestClient(app, follow_redirects=False)
    third.post("/api/auth/login", json={"password": PASSWORD})
    assert remote.post("/api/auth/sessions/end-others").json() == {"ended": 1}
    assert third.get("/api/accounts").status_code == 401 and remote.get("/api/accounts").status_code == 200


def test_calendar_feed_takes_its_own_token(remote, store):
    _set_up(remote, store)
    info = remote.get("/api/calendar/info").json()
    assert info["feed_token"] and "token" not in info["feed_url"]
    calendar_app = TestClient(app, follow_redirects=False)
    assert calendar_app.get("/api/calendar/feed.ics").status_code == 401
    assert calendar_app.get("/api/calendar/feed.ics?token=guess").status_code == 401
    assert calendar_app.get(f"/api/calendar/feed.ics?token={info['feed_token']}").status_code != 401
    assert calendar_app.get(f"/api/accounts?token={info['feed_token']}").status_code == 401    # only for the feed
    assert remote.post("/api/auth/feed-token", json={"password": "wrong password!!"}).status_code == 401
    assert remote.post("/api/auth/feed-token", json={"password": PASSWORD}).status_code == 200
    assert calendar_app.get(f"/api/calendar/feed.ics?token={info['feed_token']}").status_code == 401


def test_mcp_keeps_its_token_and_is_never_open(remote, store):
    _set_up(remote, store)
    db = SessionLocal()
    try:
        mcp = mcp_token.get_or_create_token(db)
        rpc = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
        client = TestClient(app, follow_redirects=False)
        client.no_mcp_token = True
        assert client.post("/mcp", json=rpc).status_code == 401
        assert client.post("/mcp", json=rpc, headers={"Authorization": f"Bearer {mcp}"}).status_code == 200
        features.set_enabled(db, "mcp_token_required", False)
        try:
            assert client.post("/mcp", json=rpc).status_code == 401            # flag off, but a login is required
            script = remote.post("/api/auth/tokens", json={"name": "assistant", "password": PASSWORD}).json()["token"]
            assert client.post("/mcp", json=rpc, headers={"Authorization": f"Bearer {script}"}).status_code == 200
        finally:
            features.set_enabled(db, "mcp_token_required", True)
    finally:
        db.close()


def test_web_interface_files_stay_reachable(remote, store, tmp_path, monkeypatch):
    """The login page is part of the web interface, so its files load without a login; the data does not."""
    folder = tmp_path / "dist"
    (folder / "assets").mkdir(parents=True)
    (folder / "index.html").write_text("<!doctype html><div id=root></div>")
    (folder / "assets" / "app-1.js").write_text("1")
    monkeypatch.setenv("BUBLEX_SERVE_FRONTEND", "1")
    monkeypatch.setenv("BUBLEX_FRONTEND_DIST", str(folder))
    try:
        assert frontend_static.install(app)
        assert remote.get("/").status_code == 200 and remote.get("/accounts/3").status_code == 200
        assert remote.get("/assets/app-1.js").status_code == 200
        assert remote.get("/api/accounts").status_code == 401 and remote.get("/docs").status_code == 401
    finally:
        app.router.routes[:] = [r for r in app.router.routes if not isinstance(r, frontend_static._WebUiRoute)]
        frontend_static._dist = None


# ----------------------------------------------------------------------------- on this computer

def test_local_use_needs_no_login_and_creates_nothing(local, store):
    status = local.get("/api/auth/status").json()
    assert status == {**status, "login_required": False, "reason": None, "password_set": False, "setup_needed": False, "switch_on": False, "switch_fixed": False}
    assert local.get("/api/accounts").status_code == 200
    assert not auth.db_path().exists() and not (store / "login" / "setup-code.txt").exists()


def test_switch_on_locally(local, store):
    assert local.put("/api/auth/require-login", json={"enabled": True, "password": PASSWORD}).status_code == 401   # no password yet
    first = local.post("/api/auth/password", json={"password": PASSWORD})
    assert first.status_code == 200 and len(first.json()["recovery_codes"]) == 8
    assert local.get("/api/accounts").status_code == 200                       # a password alone changes nothing here
    assert local.put("/api/auth/require-login", json={"enabled": True, "password": "wrong password!!"}).status_code == 401
    on = local.put("/api/auth/require-login", json={"enabled": True, "password": PASSWORD})
    assert on.status_code == 200 and on.json()["login_required"] and on.json()["reason"] == "switch" and on.json()["authenticated"]
    assert local.get("/api/accounts").status_code == 200                       # the caller stays logged in
    stranger = TestClient(app, base_url="http://localhost:8000", follow_redirects=False)
    assert stranger.get("/api/accounts").status_code == 401
    helper = auth.ensure_local_token()                                         # scripts/bublex.sh on this computer
    assert stranger.get("/api/accounts", headers={"Authorization": f"Bearer {helper}"}).status_code == 200
    off = local.put("/api/auth/require-login", json={"enabled": False, "password": PASSWORD})
    assert off.status_code == 200 and off.json()["login_required"] is False
    assert stranger.get("/api/accounts").status_code == 200


def test_mac_app_menu_bar_with_require_login(local, store):
    """The Mac app's own requests (#104): no cookie, no Origin, User-Agent "Bublex Mac app", the helper token of
    ~/.bublex/local-api.token (here the test's login folder) as bearer. Notifications and quick capture work
    with it; without it Bublex answers 401 with code login_required, which the menu shows as "Not signed in"."""
    local.post("/api/auth/password", json={"password": PASSWORD})
    assert local.put("/api/auth/require-login", json={"enabled": True, "password": PASSWORD}).status_code == 200
    token_file = auth.db_path().parent / "local-api.token"
    helper = token_file.read_text().strip()
    assert helper.startswith("bbl_") and len(helper) >= 40 and oct(token_file.stat().st_mode & 0o777) == "0o600"
    app_client = TestClient(app, base_url="http://localhost:8000", follow_redirects=False)
    mac = {"User-Agent": "Bublex Mac app"}
    signed = {**mac, "Authorization": f"Bearer {helper}"}

    refused = app_client.get("/api/notifications?status=active&limit=200", headers=mac)
    assert refused.status_code == 401 and refused.json()["code"] == "login_required"
    status = app_client.get("/api/auth/status", headers=mac).json()
    assert status["login_required"] and not status["authenticated"]              # the menu: "Not signed in"
    assert app_client.get("/api/auth/status", headers=signed).json()["authenticated"] is True

    feed = app_client.get("/api/notifications?status=active&limit=200", headers=signed)
    assert feed.status_code == 200 and "notifications" in feed.json()
    mail = "From: Alex Morgan <alex@example.com>\nTo: Priya Nair <priya@example.com>\nSubject: Mac app capture check\nMessage-ID: <mac-app-104@example.com>\n\nHello Priya"
    assert app_client.post("/api/email-capture/import", data={"raw_text": mail}, headers=mac).status_code == 401
    saved = app_client.post("/api/email-capture/import", data={"raw_text": mail}, headers=signed)
    try:
        assert saved.status_code in (200, 201), saved.text
        assert saved.json()["note"]["note_id"]
    finally:   # the test database is shared with test_email_capture, which counts captures
        from app.models.email_capture import EmailCapture

        note_id = (saved.json().get("note") or {}).get("note_id") if saved.status_code < 300 else None
        if note_id:
            assert app_client.delete(f"/api/notes/{note_id}", headers=signed).status_code == 204
        db = SessionLocal()
        try:
            db.query(EmailCapture).filter(EmailCapture.message_id.like("%mac-app-104%")).delete(synchronize_session=False)
            db.commit()
        finally:
            db.close()
    assert app_client.get("/api/notifications", headers={**mac, "Authorization": f"Bearer {helper}x"}).status_code == 401   # a wrong token


def test_installation_can_fix_the_mode(local, store, monkeypatch):
    local.post("/api/auth/password", json={"password": PASSWORD})
    monkeypatch.setenv("BUBLEX_LOGIN", "required")
    status = local.get("/api/auth/status").json()
    assert status["login_required"] and status["reason"] == "env" and status["switch_fixed"]
    assert local.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200
    assert local.put("/api/auth/require-login", json={"enabled": False, "password": PASSWORD}).status_code == 409
    monkeypatch.setenv("BUBLEX_LOGIN", "off")
    assert TestClient(app).get("/api/accounts").status_code == 200


# ----------------------------------------------------------------------------- reset paths

def test_reset_command(remote, store, capsys):
    _set_up(remote, store)
    token = remote.post("/api/auth/tokens", json={"name": "t", "password": PASSWORD}).json()["token"]
    assert auth_cli.main(["reset-password", "--yes"]) == 0
    printed = capsys.readouterr().out
    code = _setup_code(store)
    assert code in printed and PASSWORD not in printed
    assert not auth.password_set() and auth.recovery_codes_left() == 0
    assert remote.get("/api/accounts").status_code == 401
    assert remote.get("/api/accounts", headers={"Authorization": f"Bearer {token}"}).status_code == 401
    assert remote.post("/api/auth/login", json={"password": PASSWORD}).status_code == 409
    assert remote.post("/api/auth/setup", json={"setup_code": code, "password": OTHER}).status_code == 200
    assert auth_cli.main(["status"]) == 0 and auth_cli.main([]) == 2


def test_reset_command_asks_first(store, monkeypatch):
    auth.set_password(PASSWORD)
    monkeypatch.setattr("builtins.input", lambda _prompt: "n")
    assert auth_cli.main(["reset-password"]) == 1 and auth.password_set()


def test_reset_file(remote, store):
    _set_up(remote, store)
    (store / "data" / auth.RESET_FILE_NAME).write_text("")
    status = remote.get("/api/auth/status").json()                              # noticed at the next visit of the login page
    assert status["setup_needed"] and not status["authenticated"]
    assert not (store / "data" / auth.RESET_FILE_NAME).exists() and not auth.password_set()
    assert remote.post("/api/auth/setup", json={"setup_code": _setup_code(store), "password": OTHER}).status_code == 200


def test_unreadable_login_file_fails_closed(remote, store, monkeypatch):
    def broken(*_args, **_kwargs):
        raise OSError("disk gone")

    monkeypatch.setattr(auth, "required_for", broken)
    assert remote.get("/api/accounts").status_code == 503


# ----------------------------------------------------------------------------- second factor (#96)

import pyotp  # noqa: E402


def _code(secret: str, now: float) -> str:
    return pyotp.TOTP(secret).generate_otp(int(now // 30))


def _clock(monkeypatch, start=1_800_000_000.0):
    now = [start]
    monkeypatch.setattr(auth, "_now", lambda: now[0])
    return now


def _switch_on_totp(client, now) -> str:
    assert client.post("/api/auth/totp/start", json={"password": "wrong password!!"}).status_code == 401
    started = client.post("/api/auth/totp/start", json={"password": PASSWORD})
    assert started.status_code == 200, started.text
    body = started.json()
    secret = body["secret"]
    assert body["otpauth_uri"].startswith("otpauth://totp/Bublex:owner?") and f"secret={secret}" in body["otpauth_uri"]
    assert body["qr_svg"].startswith("data:image/svg+xml")
    assert client.get("/api/auth/status").json()["totp_enabled"] is False          # not before a confirmed code
    assert client.post("/api/auth/totp/confirm", json={"code": "000000" if _code(secret, now[0]) != "000000" else "111111"}).status_code == 401
    confirmed = client.post("/api/auth/totp/confirm", json={"code": _code(secret, now[0])})
    assert confirmed.status_code == 200 and confirmed.json()["totp_enabled"] is True and confirmed.json()["totp_enabled_at"]
    return secret


def test_totp_codes_work_once_and_allow_small_drift(store, monkeypatch):
    now = _clock(monkeypatch)
    auth.set_password(PASSWORD)
    secret = auth.start_totp()["secret"]
    assert not auth.totp_enabled()
    now[0] += auth.TOTP_PENDING_SECONDS + 1
    assert not auth.confirm_totp(_code(secret, now[0]))                     # the QR code expired
    secret = auth.start_totp()["secret"]
    assert auth.confirm_totp(_code(secret, now[0]))
    assert not auth.verify_totp(_code(secret, now[0]))                      # the code that confirmed is used up
    now[0] += 30
    code = _code(secret, now[0])
    assert auth.verify_totp(code) and not auth.verify_totp(code)            # each code works once
    now[0] += 60
    assert auth.verify_totp(_code(secret, now[0] - 30))                     # one step of clock drift
    assert not auth.verify_totp(_code(secret, now[0] - 90))                 # older ones never
    assert not auth.verify_totp("12345") and not auth.verify_totp(None)
    assert secret.encode() in open(auth.db_path(), "rb").read()             # the app needs the plain secret ...
    assert oct(auth.db_path().stat().st_mode & 0o777) == "0o600"            # ... so the file is the owner's only
    assert auth.disable_totp() and not auth.totp_enabled() and not auth.disable_totp()


def test_totp_needs_a_password_first(store):
    with pytest.raises(auth.AuthError):
        auth.start_totp()


def test_login_with_the_second_factor(remote, store, monkeypatch):
    now = _clock(monkeypatch)
    _set_up(remote, store)
    secret = _switch_on_totp(remote, now)
    remote.post("/api/auth/logout")
    assert remote.get("/api/accounts").status_code == 401

    first = remote.post("/api/auth/login", json={"password": PASSWORD})
    assert first.status_code == 401 and first.json()["code"] == "second_factor_required"
    assert "set-cookie" not in first.headers and remote.get("/api/accounts").status_code == 401   # the password alone is not enough
    ticket = first.json()["login_ticket"]
    assert remote.post("/api/auth/login/code", json={"login_ticket": "guess", "code": _code(secret, now[0])}).status_code == 401
    real_address = auth.client_address
    monkeypatch.setattr(auth, "client_address", lambda peer, headers: headers.get("x-test-ip") or real_address(peer, headers))
    other = TestClient(app, follow_redirects=False, headers={"X-Test-IP": "10.9.9.9"})
    assert other.post("/api/auth/login/code", json={"login_ticket": ticket, "code": _code(secret, now[0] + 30)}).status_code == 401   # tied to the address
    now[0] += 30
    done = remote.post("/api/auth/login/code", json={"login_ticket": ticket, "code": _code(secret, now[0])})
    assert done.status_code == 200 and done.json()["authenticated"] and done.json()["totp_enabled"] is True
    assert remote.get("/api/accounts").status_code == 200
    assert remote.post("/api/auth/login/code", json={"login_ticket": ticket, "code": _code(secret, now[0] + 30)}).status_code == 401   # a ticket works once

    # password and code in one call (scripts, other clients)
    third = TestClient(app, follow_redirects=False)
    now[0] += 30
    assert third.post("/api/auth/login", json={"password": PASSWORD, "code": "000000" if _code(secret, now[0]) != "000000" else "111111"}).status_code == 401
    assert third.post("/api/auth/login", json={"password": PASSWORD, "code": _code(secret, now[0])}).status_code == 200
    assert third.get("/api/accounts").status_code == 200
    # the ticket expires
    now[0] += 30
    late = TestClient(app, follow_redirects=False).post("/api/auth/login", json={"password": PASSWORD}).json()["login_ticket"]
    now[0] += auth.LOGIN_TICKET_SECONDS + 1
    ended = TestClient(app, follow_redirects=False).post("/api/auth/login/code", json={"login_ticket": late, "code": _code(secret, now[0])})
    assert ended.status_code == 401 and ended.json()["code"] == "login_ticket_expired"    # the login page asks for the password again


def test_wrong_codes_are_slowed_down_like_wrong_passwords(remote, store, monkeypatch):
    now = _clock(monkeypatch)
    _set_up(remote, store)
    secret = _switch_on_totp(remote, now)
    remote.post("/api/auth/logout")
    wrong = "000000" if _code(secret, now[0]) != "000000" else "111111"
    for attempt in range(5):
        # a right password must not clear the earlier wrong codes
        ticket = remote.post("/api/auth/login", json={"password": PASSWORD}).json()["login_ticket"]
        assert remote.post("/api/auth/login/code", json={"login_ticket": ticket, "code": wrong}).status_code == 401, attempt
    blocked = remote.post("/api/auth/login", json={"password": PASSWORD})
    assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) > 0
    assert remote.post("/api/auth/login/code", json={"login_ticket": ticket, "code": _code(secret, now[0] + 30)}).status_code == 429


def test_a_ticket_ends_after_five_wrong_codes(store, monkeypatch):
    _clock(monkeypatch)
    ticket = auth.new_login_ticket("1.2.3.4")
    for _ in range(auth.LOGIN_TICKET_TRIES - 1):
        auth.login_ticket_failed(ticket)
    assert auth.login_ticket_valid(ticket, "1.2.3.4") and not auth.login_ticket_valid(ticket, "5.6.7.8")
    auth.login_ticket_failed(ticket)
    assert not auth.login_ticket_valid(ticket, "1.2.3.4")


def test_second_factor_can_be_switched_off_with_the_password(remote, store, monkeypatch):
    now = _clock(monkeypatch)
    _set_up(remote, store)
    _switch_on_totp(remote, now)
    assert remote.post("/api/auth/totp/disable", json={"password": "wrong password!!"}).status_code == 401
    off = remote.post("/api/auth/totp/disable", json={"password": PASSWORD})
    assert off.status_code == 200 and off.json()["totp_enabled"] is False
    remote.post("/api/auth/logout")
    assert remote.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200


def test_switching_the_second_factor_on_ends_the_other_browser_sessions(remote, store, monkeypatch):
    """Owner decision on #96: like a new password, the second factor logs out every other browser; this one stays."""
    now = _clock(monkeypatch)
    _set_up(remote, store)
    laptop = TestClient(app, follow_redirects=False)
    laptop.no_mcp_token = True
    assert laptop.post("/api/auth/login", json={"password": PASSWORD}).status_code == 200
    assert laptop.get("/api/accounts").status_code == 200
    _switch_on_totp(remote, now)
    assert laptop.get("/api/accounts").status_code == 401      # logged in without the code: has to log in again
    assert remote.get("/api/accounts").status_code == 200      # the browser that switched it on stays


def test_tokens_are_not_affected_by_the_second_factor(remote, store, monkeypatch):
    now = _clock(monkeypatch)
    _set_up(remote, store)
    script = remote.post("/api/auth/tokens", json={"name": "nightly export", "password": PASSWORD}).json()["token"]
    _switch_on_totp(remote, now)
    client = TestClient(app, follow_redirects=False)
    client.no_mcp_token = True
    assert client.get("/api/accounts", headers={"Authorization": f"Bearer {script}"}).status_code == 200
    db = SessionLocal()
    try:
        mcp = mcp_token.get_or_create_token(db)
    finally:
        db.close()
    rpc = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
    assert client.post("/mcp", json=rpc, headers={"Authorization": f"Bearer {mcp}"}).status_code == 200
    helper = auth.ensure_local_token()
    assert client.get("/api/accounts", headers={"Authorization": f"Bearer {helper}"}).status_code == 200


def test_status_hides_the_second_factor_from_strangers(remote, store, monkeypatch):
    now = _clock(monkeypatch)
    _set_up(remote, store)
    _switch_on_totp(remote, now)
    stranger = TestClient(app, follow_redirects=False).get("/api/auth/status").json()
    assert stranger["totp_enabled"] is None and stranger["totp_enabled_at"] is None


def test_recovery_code_removes_the_second_factor(remote, store, monkeypatch):
    now = _clock(monkeypatch)
    codes = _set_up(remote, store).json()["recovery_codes"]
    _switch_on_totp(remote, now)
    phone_lost = TestClient(app, follow_redirects=False)
    recovered = phone_lost.post("/api/auth/recover", json={"recovery_code": codes[0], "password": OTHER})
    assert recovered.status_code == 200 and recovered.json()["totp_enabled"] is False
    assert not auth.totp_enabled()
    again = TestClient(app, follow_redirects=False)
    assert again.post("/api/auth/login", json={"password": OTHER}).status_code == 200      # no code asked any more


def test_reset_command_and_file_remove_the_second_factor(remote, store, monkeypatch, capsys):
    now = _clock(monkeypatch)
    _set_up(remote, store)
    _switch_on_totp(remote, now)
    assert auth_cli.main(["status"]) == 0 and "Second factor  : on" in capsys.readouterr().out
    assert auth_cli.main(["reset-password", "--yes"]) == 0
    assert not auth.totp_enabled() and "second factor" in capsys.readouterr().out
    assert remote.post("/api/auth/setup", json={"setup_code": _setup_code(store), "password": PASSWORD}).status_code == 200
    now[0] += 60
    started = remote.post("/api/auth/totp/start", json={"password": PASSWORD}).json()["secret"]
    assert remote.post("/api/auth/totp/confirm", json={"code": _code(started, now[0])}).status_code == 200
    (store / "data" / auth.RESET_FILE_NAME).write_text("")
    assert remote.get("/api/auth/status").json()["setup_needed"]
    assert not auth.totp_enabled()
