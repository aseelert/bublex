"""Update check (#122): git comparison against a temporary origin, the REST API, the flag and the bell notification."""
import os
import subprocess
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_update_check.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import version  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import update_check  # noqa: E402

init_db()
client = TestClient(app)


def git(cwd, *args):
    done = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, check=True,
                          env={**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com"})
    return done.stdout.strip()


def commit(repo, subject, changelog_title=None):
    path = os.path.join(repo, "docs")
    os.makedirs(path, exist_ok=True)
    log = os.path.join(path, "changelog.md")
    text = open(log).read() if os.path.exists(log) else "# Changelog\n\n## [Unreleased]\n\n### Added\n\n"
    if changelog_title:
        text = text.replace("### Added\n\n", f"### Added\n\n- **{changelog_title}.** Text.\n", 1)
    open(log, "w").write(text)
    open(os.path.join(repo, "f.txt"), "a").write(subject + "\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", subject)
    return git(repo, "rev-parse", "--short", "HEAD")


@pytest.fixture()
def repos(tmp_path, monkeypatch):
    origin = str(tmp_path / "origin.git")
    author = str(tmp_path / "author")
    running = str(tmp_path / "running")
    git(str(tmp_path), "init", "-q", "--bare", "-b", "main", origin)
    git(str(tmp_path), "clone", "-q", origin, author)
    git(author, "checkout", "-q", "-b", "main")
    first = commit(author, "first", "Old feature")
    git(author, "push", "-q", "origin", "main")
    git(str(tmp_path), "clone", "-q", origin, running)
    monkeypatch.setattr(version, "_REPO_ROOT", running)
    monkeypatch.setattr(version, "git_info", lambda: {"commit": git(running, "rev-parse", "--short", "HEAD"), "branch": git(running, "rev-parse", "--abbrev-ref", "HEAD")})
    monkeypatch.setenv("BUBLEX_UPDATE_CHECK_NETWORK", "on")  # these tests fetch from their own temporary origin
    update_check.reset_for_tests()
    return {"author": author, "running": running, "first": first}


def test_up_to_date_then_behind_with_commits_and_changelog_titles(repos):
    assert update_check.compute_status()["status"] == "up_to_date"
    commit(repos["author"], "add calendar thing", "New calendar thing")
    second = commit(repos["author"], "fix a bug")
    git(repos["author"], "push", "-q", "origin", "main")
    status = update_check.compute_status()
    assert status["status"] == "behind" and status["behind_count"] == 2
    assert status["remote_commit"] == second and status["running_commit"] == repos["first"]
    assert [c["subject"] for c in status["commits"]] == ["fix a bug", "add calendar thing"]
    assert status["changelog_titles"] == ["New calendar thing"]  # "Old feature" is already running
    assert any("git pull" in s for s in status["steps"]) and status["commands"][1:] == ["git pull", "./scripts/bublex.sh setup", "./scripts/bublex.sh restart"]
    assert status["commands"][0].startswith("cd ") and status["steps"][0].startswith("Open a terminal")


def test_pulled_but_not_restarted_asks_for_a_restart(repos, monkeypatch):
    commit(repos["author"], "newer")
    git(repos["author"], "push", "-q", "origin", "main")
    git(repos["running"], "pull", "-q", "origin", "main")  # the folder is updated, the process still runs `first`
    monkeypatch.setattr(version, "git_info", lambda: {"commit": repos["first"], "branch": "main"})
    status = update_check.compute_status()
    assert status["status"] == "restart_needed" and status["restart_needed"] is True
    assert repos["first"] in status["message"]
    # and a plain pull with the process restarted (running == folder) is up to date again
    monkeypatch.setattr(version, "git_info", lambda: {"commit": git(repos["running"], "rev-parse", "--short", "HEAD"), "branch": "main"})
    assert update_check.compute_status()["status"] == "up_to_date"


def test_feature_branch_no_remote_and_unreachable_remote_never_raise(repos, monkeypatch):
    git(repos["running"], "checkout", "-q", "-b", "feature/x")
    status = update_check.compute_status()
    assert status["status"] == "not_on_main" and "feature/x" in status["message"]
    git(repos["running"], "checkout", "-q", "main")
    git(repos["running"], "remote", "set-url", "origin", "/nonexistent/path.git")
    assert update_check.compute_status()["status"] == "cannot_check"
    git(repos["running"], "remote", "remove", "origin")
    assert update_check.compute_status()["status"] == "cannot_check"


def test_api_is_off_by_default_and_the_flag_switches_it_on_and_off(repos, monkeypatch):
    # off by default: checking needs network access to the repository, so it is opt-in
    assert any(f["key"] == "update_check" and f["enabled"] is False and f["default"] is False for f in client.get("/api/admin/features").json())
    assert client.get("/api/admin/update-check").json()["status"] == "disabled"
    client.put("/api/admin/features/update_check", json={"enabled": True})
    assert client.get("/api/admin/update-check").json()["status"] == "unchecked"  # on, nothing fetched yet
    client.put("/api/admin/features/update_check", json={"enabled": False})
    try:
        calls = []
        monkeypatch.setattr(update_check, "compute_status", lambda: calls.append(1) or {})
        assert client.get("/api/admin/update-check").json()["status"] == "disabled"
        assert client.post("/api/admin/update-check").status_code == 403
        assert calls == []  # switched off: nothing contacts the remote
    finally:
        client.put("/api/admin/features/update_check", json={"enabled": False})


def test_environment_switch_keeps_the_check_from_fetching(repos, monkeypatch):
    monkeypatch.setenv("BUBLEX_UPDATE_CHECK_NETWORK", "off")
    status = update_check.compute_status()
    assert status["status"] == "cannot_check" and "BUBLEX_UPDATE_CHECK_NETWORK" in status["message"]


def _fake(monkeypatch, remote, count=3):
    status = {**update_check._base("behind"), "remote_commit": remote, "behind_count": count, "running_commit": "aaaaaaa",
              "checked_at": "2026-10-14T10:00:00Z", "commits": [{"sha": remote, "subject": "x"}]}
    monkeypatch.setattr(update_check, "compute_status", lambda: dict(status))
    monkeypatch.setattr(update_check, "refresh_in_background", lambda: False)


def test_bell_notification_dismiss_and_return_for_a_newer_commit(repos, monkeypatch):
    client.put("/api/admin/features/update_check", json={"enabled": True})
    try:
        _fake(monkeypatch, "bbbbbbb")
        checked = client.post("/api/admin/update-check").json()
        assert checked["status"] == "behind" and checked["behind_count"] == 3
        rows = [n for n in client.get("/api/notifications").json()["notifications"] if n["kind"] == "update_available"]
        assert len(rows) == 1 and rows[0]["key"] == "update:bbbbbbb" and rows[0]["severity"] == "info"
        assert rows[0]["title"] == "Update available: 3 new changes on main" and rows[0]["entity_type"] == "update"
        assert client.get("/api/notifications").json()["counts"]["attention"] >= 1  # the bell badge shows it
        assert client.post("/api/notifications/dismiss", json={"keys": ["update:bbbbbbb"]}).status_code == 200
        assert not [n for n in client.get("/api/notifications").json()["notifications"] if n["kind"] == "update_available"]
        _fake(monkeypatch, "ccccccc", 4)
        client.post("/api/admin/update-check")
        again = [n for n in client.get("/api/notifications").json()["notifications"] if n["kind"] == "update_available"]
        assert [n["key"] for n in again] == ["update:ccccccc"]  # a newer commit brings it back
    finally:
        client.put("/api/admin/features/update_check", json={"enabled": False})
    assert not [n for n in client.get("/api/notifications").json()["notifications"] if n["kind"] == "update_available"]


def test_mcp_tool_is_read_only_and_follows_the_flag():
    from app.api import mcp as mcp_api
    from app.database import SessionLocal

    assert "bublex_get_update_status" in mcp_api.TOOL_HANDLERS
    db = SessionLocal()
    try:
        update_check.reset_for_tests()
        assert mcp_api.TOOL_HANDLERS["bublex_get_update_status"](db, {})["status"] == "disabled"  # off by default
        client.put("/api/admin/features/update_check", json={"enabled": True})
        assert mcp_api.TOOL_HANDLERS["bublex_get_update_status"](db, {})["status"] == "unchecked"  # on, not fetched yet
        client.put("/api/admin/features/update_check", json={"enabled": False})
        assert mcp_api.TOOL_HANDLERS["bublex_get_update_status"](db, {})["status"] == "disabled"
    finally:
        client.put("/api/admin/features/update_check", json={"enabled": False})
        db.close()


def test_a_second_check_while_one_runs_does_not_deadlock(repos, monkeypatch):
    """Regression: check_now() used to call get_cached() inside the lock it held, so a second call hung forever."""
    import threading

    started, release = threading.Event(), threading.Event()
    done = {"status": "up_to_date", **update_check._base("up_to_date")}

    def slow():
        started.set()
        release.wait(10)
        return dict(done)

    monkeypatch.setattr(update_check, "compute_status", slow)
    first = threading.Thread(target=update_check.check_now, daemon=True)
    first.start()
    assert started.wait(5)
    results = {}

    def second():
        results["check"] = update_check.check_now()  # a check is already running
        results["cached"] = update_check.get_cached()
        results["refresh"] = update_check.refresh_in_background()

    t = threading.Thread(target=second, daemon=True)
    t.start()
    t.join(5)
    assert not t.is_alive(), "check_now / get_cached blocked while another check was running"
    assert results["check"]["status"] in ("unchecked", "up_to_date")
    release.set()
    first.join(5)
    assert update_check.get_cached()["status"] == "up_to_date"
    assert update_check._running is False


def test_remote_host_and_port_are_read_from_the_url():
    f = update_check.remote_host_port
    assert f("https://github.com/alexander/bublex.git") == ("github.com", 443)
    assert f("git@github.com:alexander/repo.git") == ("github.com", 22)
    assert f("ssh://git@github.com:2222/alexander/repo.git") == ("github.com", 2222)
    assert f("http://localhost:8080/x.git") == ("localhost", 8080)
    assert f("/tmp/some/local/origin.git") is None  # a local path needs no network
    assert f(None) is None


def test_offline_git_server_is_not_an_error_and_git_is_not_even_tried(repos, monkeypatch):
    # point origin at a port nobody listens on (connection refused at once, like a server that is down)
    git(repos["running"], "remote", "set-url", "origin", "https://127.0.0.1:9/org/repo.git")
    calls = []
    real = update_check._git
    monkeypatch.setattr(update_check, "_git", lambda *a, **k: calls.append(a[0]) or real(*a, **k))
    status = update_check.compute_status()
    assert status["status"] == "cannot_check" and status["reachable"] is False
    assert "127.0.0.1" in status["message"] and "not reachable" in status["message"] and "nothing is wrong" in status["message"]
    assert "fetch" not in calls  # the reachability test comes first, git is never started against a dead host


def test_failed_checks_are_retried_after_30_minutes_not_24_hours(repos, monkeypatch):
    from datetime import datetime, timedelta, timezone

    stamp = lambda minutes: (datetime.now(timezone.utc) - timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")
    monkeypatch.setattr(update_check, "get_cached", lambda: {"status": "cannot_check", "checked_at": stamp(10)})
    assert update_check.is_stale() is False
    monkeypatch.setattr(update_check, "get_cached", lambda: {"status": "cannot_check", "checked_at": stamp(31)})
    assert update_check.is_stale() is True
    monkeypatch.setattr(update_check, "get_cached", lambda: {"status": "up_to_date", "checked_at": stamp(60)})
    assert update_check.is_stale() is False  # a good result is kept for a day
    monkeypatch.setattr(update_check, "get_cached", lambda: {"status": "up_to_date", "checked_at": stamp(25 * 60)})
    assert update_check.is_stale() is True
