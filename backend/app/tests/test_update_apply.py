"""Update now (#136): preflight, backup of SQLite + Milvus, pull, status file, REST API, install-method detection.

Everything runs against temporary git repositories, a temporary SQLite file and a fake Milvus file.
Nothing is installed or restarted: the heavy parts are replaced through ``update_apply.api_hooks``.
"""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_update_apply.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import features, version  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import install_method, update_apply, update_check  # noqa: E402

init_db()
client = TestClient(app)


def git(cwd, *args):
    done = subprocess.run(["git", *args], cwd=cwd, capture_output=True, text=True, check=True,
                          env={**os.environ, "GIT_AUTHOR_NAME": "t", "GIT_AUTHOR_EMAIL": "t@example.com", "GIT_COMMITTER_NAME": "t", "GIT_COMMITTER_EMAIL": "t@example.com"})
    return done.stdout.strip()


def commit(repo, name, text="x\n"):
    path = os.path.join(repo, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "a") as f:
        f.write(text)
    git(repo, "add", name)
    git(repo, "commit", "-q", "-m", f"change {name}")


class Fake:
    """Hooks that record instead of installing or restarting."""

    def __init__(self):
        self.calls = []
        self.hooks = update_apply.Hooks(
            setup=lambda: self.calls.append("setup"),
            restart=lambda frontend: self.calls.append(f"restart frontend={frontend}"),
            verify=lambda commit: {"ok": True, "problems": [], "detail": "ok"},
        )


@pytest.fixture()
def env(tmp_path, monkeypatch):
    origin = str(tmp_path / "origin.git")
    author = str(tmp_path / "author")
    running = str(tmp_path / "running")
    git(str(tmp_path), "init", "-q", "--bare", "-b", "main", origin)
    git(str(tmp_path), "clone", "-q", origin, author)
    git(author, "checkout", "-q", "-b", "main")
    commit(author, "first.txt")
    git(author, "push", "-q", "origin", "main")
    git(str(tmp_path), "clone", "-q", origin, running)

    live = str(tmp_path / "data" / "notes.db")
    os.makedirs(os.path.dirname(live))
    conn = sqlite3.connect(live)
    conn.execute("CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT)")
    conn.execute("CREATE TABLE action_items (id INTEGER PRIMARY KEY)")
    conn.executemany("INSERT INTO notes (title) VALUES (?)", [("a",), ("b",)])
    conn.execute("INSERT INTO action_items DEFAULT VALUES")
    conn.commit()
    conn.close()
    milvus = str(tmp_path / "data" / "milvus_lite.db")
    with open(milvus, "wb") as f:
        f.write(b"fake-milvus" * 100)
    backups = str(tmp_path / "backups")

    monkeypatch.setattr(version, "_REPO_ROOT", running)
    monkeypatch.setattr(version, "git_info", lambda: {"commit": git(running, "rev-parse", "--short", "HEAD"), "branch": git(running, "rev-parse", "--abbrev-ref", "HEAD")})
    monkeypatch.setenv("BUBLEX_UPDATE_CHECK_NETWORK", "on")
    monkeypatch.delenv("BUBLEX_INSTALL", raising=False)
    monkeypatch.setattr(update_apply, "resolve_sqlite_path", lambda *a: live)
    monkeypatch.setattr(update_apply, "resolve_milvus_path", lambda: milvus)
    monkeypatch.setattr(update_apply, "backup_settings", lambda: {"directory": backups, "encrypt": False})
    update_check.reset_for_tests()
    fake = Fake()
    monkeypatch.setattr(update_apply, "api_hooks", fake.hooks)
    return {"author": author, "running": running, "backups": backups, "live": live, "milvus": milvus, "fake": fake, "tmp": tmp_path}


def push_new(env, name="second.txt"):
    commit(env["author"], name)
    git(env["author"], "push", "-q", "origin", "main")


@pytest.fixture(autouse=True)
def _reset_update_flags():
    """Both flags default to off now; never leave an override behind for other test files."""
    yield
    set_flags(False, False)


def set_flags(update_apply_on, update_check_on=True):
    db = SessionLocal()
    try:
        features.set_enabled(db, "update_apply", update_apply_on)
        features.set_enabled(db, "update_check", update_check_on)
    finally:
        db.close()


# ------------------------------------------------------------------ preflight

def test_plan_ready_when_behind(env):
    push_new(env, "backend/requirements.txt")
    plan = update_apply.build_plan()
    assert plan["blockers"] == [] and plan["can_apply"] is True
    assert plan["install_method"] == "git"
    assert plan["target"]["behind_count"] == 1 and plan["target"]["commit"]
    assert plan["dependency_files_changed"] == ["backend/requirements.txt"]
    assert plan["current"]["branch"] == "main"
    will_write = plan["backup"]["will_write"]
    assert [os.path.basename(p) for p in will_write] == ["notes.db", "milvus_lite.db"]
    assert all(p.startswith(os.path.join(env["backups"], "pre-update")) for p in will_write)
    assert plan["backup"]["free_bytes"] > 0 and plan["backup"]["encrypted"] is False
    assert len(plan["steps"]) == 6  # human-readable plan; the status has 7 steps (restart split in backend + frontend)


def test_plan_blocks_when_up_to_date(env):
    plan = update_apply.build_plan()
    assert plan["can_apply"] is False and any("up to date" in b for b in plan["blockers"])


def test_plan_blocks_dirty_tree(env):
    push_new(env)
    with open(os.path.join(env["running"], "first.txt"), "a") as f:
        f.write("local edit\n")
    plan = update_apply.build_plan()
    assert not plan["can_apply"] and any("uncommitted" in b for b in plan["blockers"])


def test_plan_blocks_other_branch(env):
    push_new(env)
    git(env["running"], "checkout", "-q", "-b", "feature")
    plan = update_apply.build_plan()
    assert not plan["can_apply"] and any("'feature'" in b for b in plan["blockers"])


def test_plan_blocks_non_fast_forward(env):
    push_new(env)
    commit(env["running"], "local.txt")  # a local commit origin/main does not contain
    plan = update_apply.build_plan()
    assert not plan["can_apply"] and any("fast-forward" in b for b in plan["blockers"])


def test_plan_blocks_without_space(env, monkeypatch):
    push_new(env)
    monkeypatch.setattr(update_apply, "free_bytes", lambda path: 10)
    plan = update_apply.build_plan()
    assert not plan["can_apply"] and any("free disk space" in b for b in plan["blockers"])


@pytest.mark.skipif(os.geteuid() == 0, reason="root can write anywhere")
def test_plan_blocks_unwritable_backup_dir(env):
    push_new(env)
    os.makedirs(env["backups"])
    os.chmod(env["backups"], 0o500)
    try:
        plan = update_apply.build_plan()
    finally:
        os.chmod(env["backups"], 0o700)
    assert not plan["can_apply"] and any("not writable" in b for b in plan["blockers"])


def test_plan_blocks_while_another_update_runs(env):
    push_new(env)
    path = update_apply.status_path(env["backups"])
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps({"state": "running", "updated_at": update_apply._now()}))
    plan = update_apply.build_plan()
    assert not plan["can_apply"] and any("already running" in b for b in plan["blockers"])


def test_stale_running_state_is_reported_failed(env):
    path = update_apply.status_path(env["backups"])
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps({"state": "running", "updated_at": "2020-01-01T00:00:00Z"}))
    assert update_apply.read_status(env["backups"])["state"] == "failed"


# ------------------------------------------------------------------ the update itself

def test_apply_backs_up_both_stores_then_pulls(env):
    push_new(env, "frontend/package-lock.json")
    events = []
    result = update_apply.run_apply(emit=events.append, hooks=env["fake"].hooks, restart=True)
    # the default API hooks are detached: with the fake hooks the restart is recorded and the job waits for `finish`
    assert result["state"] == "restarting"
    files = result["backup"]["files"]
    assert [os.path.basename(f["path"]) for f in files] == ["notes.db", "milvus_lite.db"]
    assert all(os.path.getsize(f["path"]) == f["size"] > 0 for f in files)
    folder = result["backup"]["directory"]
    assert os.path.basename(folder).endswith("_" + result["before"]["commit"])
    conn = sqlite3.connect(os.path.join(folder, "notes.db"))
    assert conn.execute("SELECT COUNT(*) FROM notes").fetchone()[0] == 2
    conn.close()
    assert result["before"]["notes"] == 2 and result["before"]["activities"] == 1
    assert os.path.exists(os.path.join(env["running"], "second.txt")) or os.path.exists(os.path.join(env["running"], "frontend", "package-lock.json"))
    assert env["fake"].calls == ["setup", "restart frontend=True"]
    names = [(e["name"], e["state"]) for e in events if e["event"] == "step"]
    assert names.index(("backup", "done")) < names.index(("pull", "running"))


def test_finish_closes_the_status_after_restart(env):
    push_new(env)
    update_apply.run_apply(hooks=env["fake"].hooks)
    done = update_apply.finish(env["fake"].hooks)
    assert done["state"] == "done" and done["after"]["notes"] == 2
    assert update_apply.read_status(env["backups"])["state"] == "done"  # survives: read back from the file


def test_no_restart_skips_restart_and_setup(env):
    push_new(env)
    result = update_apply.run_apply(hooks=env["fake"].hooks, restart=False)
    assert result["state"] == "done" and env["fake"].calls == []
    for name in ("restart_backend", "restart_frontend"):
        assert "skipped" in [s for s in result["steps"] if s["name"] == name][0]["detail"]


def test_failed_backup_stops_before_the_pull(env, monkeypatch):
    push_new(env)
    head = git(env["running"], "rev-parse", "HEAD")

    def broken(source, dest):
        raise update_apply.BackupError("disk exploded")

    monkeypatch.setattr(update_apply, "backup_sqlite", broken)
    result = update_apply.run_apply(hooks=env["fake"].hooks)
    assert result["state"] == "failed" and "nothing was updated" in result["error"]
    assert git(env["running"], "rev-parse", "HEAD") == head  # no pull happened
    assert env["fake"].calls == []
    assert [s["state"] for s in result["steps"] if s["name"] == "pull"] == ["pending"]


def test_failed_milvus_backup_also_stops_the_update(env, monkeypatch):
    push_new(env)
    head = git(env["running"], "rev-parse", "HEAD")

    def broken(source, dest):
        raise update_apply.BackupError("vector store kept changing")

    monkeypatch.setattr(update_apply, "backup_file_best_effort", broken)
    result = update_apply.run_apply(hooks=env["fake"].hooks)
    assert result["state"] == "failed" and git(env["running"], "rev-parse", "HEAD") == head


def test_blocked_apply_raises_and_changes_nothing(env):
    with pytest.raises(update_apply.UpdateBlocked):
        update_apply.run_apply(hooks=env["fake"].hooks)
    assert not os.path.exists(env["backups"])


def test_verification_failure_is_reported_with_restore_hint(env):
    push_new(env)
    bad = update_apply.Hooks(setup=lambda: None, restart=lambda f: None, detached_restart=False,
                             verify=lambda c: {"ok": False, "problems": ["Migrations are 'pending'."], "detail": ""})
    result = update_apply.run_apply(hooks=bad)
    assert result["state"] == "failed" and "restore" in result["error"].lower() and result["backup"]["directory"] in result["error"]


# ------------------------------------------------------------------ REST API

def test_apply_is_403_while_flag_is_off(env):
    set_flags(False)
    assert client.post("/api/admin/update/apply", json={"confirm": True}).status_code == 403


def test_apply_is_403_without_update_check(env):
    set_flags(True, update_check_on=False)
    try:
        assert client.post("/api/admin/update/apply", json={"confirm": True}).status_code == 403
    finally:
        set_flags(False)


def test_apply_without_confirm_is_400(env):
    set_flags(True)
    try:
        assert client.post("/api/admin/update/apply", json={}).status_code == 400
        assert client.post("/api/admin/update/apply", json={"confirm": False}).status_code == 400
    finally:
        set_flags(False)


def test_apply_with_blockers_is_422(env):
    set_flags(True)
    try:  # up to date: nothing to pull
        response = client.post("/api/admin/update/apply", json={"confirm": True})
        assert response.status_code == 422
        assert any("up to date" in b for b in response.json()["detail"]["blockers"])
    finally:
        set_flags(False)


def test_apply_while_running_is_409(env):
    set_flags(True)
    try:
        push_new(env)
        path = update_apply.status_path(env["backups"])
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({"state": "restarting", "updated_at": update_apply._now()}))
        assert client.post("/api/admin/update/apply", json={"confirm": True}).status_code == 409
    finally:
        set_flags(False)


def test_apply_returns_202_and_status_is_readable(env, monkeypatch):
    """The endpoint starts the (detached) update and answers 202 with a job id; the status file is its progress.
    The detached process is replaced here by running the same core in a thread with fake hooks."""
    import threading
    import time

    started = {}

    def fake_spawn(job_id, restart):
        started["id"] = job_id
        threading.Thread(target=lambda: update_apply.run_apply(hooks=env["fake"].hooks, restart=restart, job_id=job_id), daemon=True).start()

    monkeypatch.setattr(update_apply, "_spawn_detached", fake_spawn)
    set_flags(True)
    try:
        push_new(env)
        response = client.post("/api/admin/update/apply", json={"confirm": True})
        assert response.status_code == 202 and response.json()["job_id"] == started["id"]
        for _ in range(100):
            status = client.get("/api/admin/update/status").json()
            if status["state"] == "restarting":
                break
            time.sleep(0.1)
        assert status["state"] == "restarting" and status["job_id"] == response.json()["job_id"]
        assert len(status["backup"]["files"]) == 2 and status["before"]["notes"] == 2
    finally:
        set_flags(False)


def test_plan_and_idle_status_endpoints(env):
    push_new(env)
    plan = client.get("/api/admin/update/plan").json()
    assert plan["can_apply"] is True and plan["install_method"] == "git"
    assert client.get("/api/admin/update/status").json()["state"] == "idle"


def test_update_apply_flag_defaults_off():
    # Update now pulls and restarts: opt-in. The check only tells, and the repository is public: on by default.
    assert features.get_feature("update_apply").default is False
    assert features.get_feature("update_check").default is True


# ------------------------------------------------------------------ install method

def test_install_method_git(env):
    assert install_method.detect() == {"method": "git", "upgrade_command": None}


def test_install_method_homebrew_by_env(env, monkeypatch):
    monkeypatch.setenv("BUBLEX_INSTALL", "homebrew")
    assert install_method.detect() == {"method": "homebrew", "upgrade_command": "brew upgrade bublex"}
    plan = update_apply.build_plan()
    assert plan["install_method"] == "homebrew" and plan["upgrade_command"] == "brew upgrade bublex" and not plan["can_apply"]


def test_install_method_homebrew_by_path(env, monkeypatch):
    monkeypatch.setattr(version, "_REPO_ROOT", "/opt/homebrew/Cellar/bublex/1.0.0/libexec")
    assert install_method.detect()["method"] == "homebrew"


def test_install_method_unknown_without_git(env, monkeypatch, tmp_path):
    folder = tmp_path / "plain"
    folder.mkdir()
    monkeypatch.setattr(version, "_REPO_ROOT", str(folder))
    assert install_method.detect() == {"method": "unknown", "upgrade_command": None}


# ------------------------------------------------------------------ command line

def test_cli_plan_json_and_blocked_exit_code(env, capsys):
    assert update_apply._cli(["plan", "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["install_method"] == "git"
    assert update_apply._cli(["apply", "--yes", "--json"]) == 2  # up to date: blocked, nothing changed
    assert json.loads(capsys.readouterr().out.strip().splitlines()[-1])["state"] == "blocked"


def test_cli_apply_prints_events_and_result(env, capsys, monkeypatch):
    push_new(env)
    monkeypatch.setattr(update_apply, "cli_hooks", update_apply.Hooks(
        setup=lambda: None, restart=lambda f: None, detached_restart=False,
        verify=lambda c: {"ok": True, "problems": [], "detail": "ok"}))
    assert update_apply._cli(["apply", "--yes", "--json"]) == 0
    lines = [json.loads(line) for line in capsys.readouterr().out.strip().splitlines()]
    assert lines[0]["event"] == "plan" and lines[0]["backup"]["will_write"]
    assert lines[-1]["event"] == "result" and lines[-1]["state"] == "done"
    assert any(l.get("event") == "step" and l["name"] == "backup" for l in lines)


def test_setup_decision_uses_what_the_pull_really_brought(env):
    """The plan saw one new commit (no dependency file); more commits land before the pull -> setup must still run."""
    push_new(env, "plain.txt")
    plan = update_apply.build_plan()
    assert plan["can_apply"] and plan["dependency_files_changed"] == []
    # another commit arrives after the plan was made, and it changes requirements.txt
    commit(env["author"], "backend/requirements.txt", "newpkg==1.0\n")
    git(env["author"], "push", "-q", "origin", "main")
    result = update_apply.run_apply(hooks=env["fake"].hooks, restart=True, plan=plan)
    assert env["fake"].calls[0] == "setup"  # plan said "no setup"; the diff of the real pull says yes
    assert result["dependency_files_changed"] == ["backend/requirements.txt"]


def test_plan_blocks_when_the_network_switch_is_off(env, monkeypatch):
    push_new(env)
    monkeypatch.setenv("BUBLEX_UPDATE_CHECK_NETWORK", "off")
    plan = update_apply.build_plan()
    assert plan["can_apply"] is False
    assert any("BUBLEX_UPDATE_CHECK_NETWORK" in b for b in plan["blockers"])


def test_counts_work_for_a_path_with_special_characters(tmp_path, monkeypatch):
    weird = tmp_path / "dir with #hash ? and %20"
    weird.mkdir()
    db = weird / "notes.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE notes (id INTEGER)")
    conn.execute("CREATE TABLE action_items (id INTEGER)")
    conn.execute("INSERT INTO notes VALUES (1)")
    conn.commit()
    conn.close()
    monkeypatch.setattr(update_apply, "resolve_sqlite_path", lambda: str(db))
    assert update_apply.counts() == {"notes": 1, "activities": 0}


def test_plan_blocks_quietly_when_the_git_server_is_not_reachable(env):
    push_new(env)
    git(env["running"], "remote", "set-url", "origin", "https://127.0.0.1:9/org/repo.git")  # nothing listens there
    plan = update_apply.build_plan()
    assert plan["can_apply"] is False
    assert any("not reachable" in b and "VPN" in b for b in plan["blockers"])


def test_in_app_update_runs_in_its_own_process_not_in_the_reloading_server(env, monkeypatch):
    """Regression: the backend reloads when `git pull` changes backend files, which killed an update running
    inside it (status stuck at 'pull running', later updates blocked by 'Another update is already running')."""
    push_new(env)
    plan = update_apply.build_plan()  # real git work happens here, before Popen is replaced
    monkeypatch.setattr(update_apply, "build_plan", lambda: plan)
    calls = []

    class FakePopen:
        def __init__(self, args, **kwargs):
            calls.append((args, kwargs))

    monkeypatch.setattr(update_apply.subprocess, "Popen", FakePopen)
    job_id = update_apply.start_job()  # no injected hooks = the real, production path
    assert len(calls) == 1
    args, kwargs = calls[0]
    assert args[1:4] == ["-m", "app.services.update_apply", "apply"] and "--yes" in args and "--json" in args
    assert args[args.index("--job-id") + 1] == job_id
    assert kwargs["start_new_session"] is True  # survives the reload of the server that started it
    assert str(kwargs["cwd"]).endswith("backend")


def test_the_detached_process_reports_under_the_id_the_app_returned(env):
    push_new(env)
    result = update_apply.run_apply(hooks=env["fake"].hooks, restart=False, job_id="abc123def456")
    assert result["job_id"] == "abc123def456"
    assert update_apply.read_status()["job_id"] == "abc123def456"


def test_a_running_update_whose_process_died_is_reported_failed_at_once(env):
    """Regression: a dead update (killed by the server reload) stayed 'running' and blocked the next update."""
    path = update_apply.status_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    stale = {**update_apply._empty_status(), "state": "running", "job_id": "dead", "pid": 2_000_000_000, "updated_at": update_apply._now(),
             "backup": {"directory": "/x", "files": []}}
    path.write_text(__import__("json").dumps(stale))
    status = update_apply.read_status()
    assert status["state"] == "failed" and "ended before it finished" in status["error"]
    assert update_apply.is_running() is False  # so the next update is not blocked
    # a live process (this one) keeps the state
    path.write_text(__import__("json").dumps({**stale, "pid": os.getpid()}))
    assert update_apply.read_status()["state"] == "running"


def test_a_fetch_that_hangs_fails_the_update_cleanly_before_anything_changes(env, monkeypatch):
    push_new(env)
    plan = update_apply.build_plan()
    head_before = update_apply._git_out("rev-parse", "HEAD")
    real = update_apply._run_git
    calls = []

    def run(*args, **kwargs):
        calls.append(args[0])
        if args[0] == "fetch":
            return update_apply.safe_git.GitResult(124, "", "", timed_out=True)
        return real(*args, **kwargs)

    monkeypatch.setattr(update_apply, "_run_git", run)
    result = update_apply.run_apply(hooks=env["fake"].hooks, restart=True, plan=plan)
    assert result["state"] == "failed" and "git fetch did not finish" in result["error"] and "Nothing was changed" in result["error"]
    assert "merge" not in calls  # the working tree was never touched
    assert update_apply._git_out("rev-parse", "HEAD") == head_before
    assert env["fake"].calls == []  # no setup, no restart


def test_a_git_lock_blocks_the_update_with_a_clear_message(env):
    push_new(env)
    lock = os.path.join(env["running"], ".git", "index.lock")
    open(lock, "w").close()
    try:
        plan = update_apply.build_plan()
        assert plan["can_apply"] is False and any("index.lock" in b for b in plan["blockers"])
    finally:
        os.remove(lock)


# ------------------------------------------------------------------ hangs, time limits, progress (update progress fix)

def _status_file(data):
    path = update_apply.status_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({**update_apply._empty_status(), **data}))


def test_a_hanging_step_is_stopped_at_its_limit_with_its_children(env, tmp_path):
    """Regression: setup (pip/npm) ran without a time limit, so a stuck install kept the update 'running' forever."""
    pidfile = tmp_path / "child.pid"
    script = f"echo installing; sleep 60 & echo $! > {pidfile}; wait"
    with pytest.raises(update_apply.UpdateFailed) as exc:
        update_apply.run_bounded(["/bin/sh", "-c", script], timeout=2, label="Installing dependencies", log_name="t-setup.log")
    assert "did not finish within 2 seconds" in str(exc.value) and "installing" in str(exc.value)
    child = int(pidfile.read_text())
    import time as _t
    for _ in range(20):
        if not update_apply._alive(child):
            break
        _t.sleep(0.1)
    assert not update_apply._alive(child)  # the whole process group was stopped, not only the shell


def test_a_long_step_writes_a_heartbeat(env, monkeypatch):
    monkeypatch.setattr(update_apply, "HEARTBEAT_SECONDS", 0)
    job = update_apply.Job(env["backups"])
    job.step("setup", "running", "backend/requirements.txt", timeout=60)
    update_apply.run_bounded(["/bin/sh", "-c", "echo Collecting fastapi; sleep 2.5"], timeout=30, label="setup",
                             log_name="t-beat.log", job=job, step="setup")
    step = [s for s in update_apply.read_status()["steps"] if s["name"] == "setup"][0]
    assert step["elapsed_s"] >= 1 and step["last_output"] == "Collecting fastapi"
    assert step["timeout_s"] == 60 and step["started_at"]


def test_a_failed_command_reports_its_exit_code_and_output(env):
    with pytest.raises(update_apply.UpdateFailed) as exc:
        update_apply.run_bounded(["/bin/sh", "-c", "echo pip says no; exit 3"], timeout=10, label="Installing dependencies", log_name="t-fail.log")
    assert "exit code 3" in str(exc.value) and "pip says no" in str(exc.value)


def test_a_setup_failure_names_the_step_and_keeps_the_backup_path(env):
    push_new(env, "backend/requirements.txt")

    def broken_setup():
        raise update_apply.UpdateFailed("Installing dependencies did not finish within 15 minutes and was stopped.")

    hooks = update_apply.Hooks(setup=broken_setup, restart=lambda f: None, verify=lambda c: {"ok": True, "problems": [], "detail": ""})
    result = update_apply.run_apply(hooks=hooks)
    assert result["state"] == "failed" and result["failed_step"] == "setup"
    assert result["error"].startswith("Installing dependencies failed:")
    assert result["backup"]["directory"] and result["backup"]["directory"] in result["error"]
    assert [s["state"] for s in result["steps"] if s["name"] == "setup"] == ["failed"]


def test_detached_restart_records_the_helper_so_a_dead_helper_is_reported(env):
    push_new(env)
    hooks = update_apply.Hooks(setup=lambda: None, restart=lambda f: 2_000_000_000, verify=lambda c: {"ok": True, "problems": [], "detail": ""})
    result = update_apply.run_apply(hooks=hooks)
    assert result["state"] == "restarting" and result["helper_pid"] == 2_000_000_000
    assert result["target_commit"] == git(env["running"], "rev-parse", "--short", "HEAD")
    status = update_apply.read_status()
    assert status["state"] == "failed" and "restart helper ended" in status["error"] and "restart_backend" in status["error"]


def test_restart_helper_restarts_backend_then_frontend_then_verifies(env):
    push_new(env)
    calls = []
    verify_seen = []
    hooks = update_apply.Hooks(setup=lambda: None, restart=lambda f: os.getpid(),
                               restart_service=lambda svc: calls.append(svc),
                               verify=lambda c: verify_seen.append(c) or {"ok": True, "problems": [], "detail": "ok"})
    update_apply.run_apply(hooks=hooks)
    done = update_apply.restart_and_finish(hooks, delay=0)
    assert calls == ["backend", "frontend"]
    assert done["state"] == "done" and verify_seen == [done["target_commit"]]
    steps = {s["name"]: s for s in done["steps"]}
    assert steps["restart_backend"]["state"] == steps["restart_frontend"]["state"] == steps["verify"]["state"] == "done"
    assert all(steps[n].get("finished_at") for n in ("restart_backend", "restart_frontend", "verify"))


def test_a_frontend_restart_failure_is_reported_with_its_step(env):
    push_new(env)

    def restart(svc):
        if svc == "frontend":
            raise update_apply.UpdateFailed("Restarting the frontend did not finish within 4 minutes and was stopped.")

    hooks = update_apply.Hooks(setup=lambda: None, restart=lambda f: os.getpid(), restart_service=restart,
                               verify=lambda c: {"ok": True, "problems": [], "detail": ""})
    update_apply.run_apply(hooks=hooks)
    result = update_apply.restart_and_finish(hooks, delay=0)
    assert result["state"] == "failed" and result["failed_step"] == "restart_frontend"
    assert "Restarting the frontend failed" in result["error"] and result["backup"]["directory"] in result["error"]
    assert update_apply.read_status()["state"] == "failed"


def test_a_step_far_past_its_limit_is_reported_failed(env):
    _status_file({"state": "restarting", "job_id": "j1", "updated_at": update_apply._now(), "steps": [
        {"name": "restart_backend", "state": "running", "detail": "", "started_at": "2020-01-01T00:00:00Z", "timeout_s": 240}]})
    status = update_apply.read_status()
    assert status["state"] == "failed" and "'restart_backend' did not finish within 4 minutes" in status["error"]
    assert update_apply.is_running() is False


def test_finish_from_an_older_helper_still_closes_the_job(env):
    """The first update after this change is run by the old code: its helper calls `finish` with the old step names."""
    _status_file({"state": "restarting", "job_id": "old", "updated_at": update_apply._now(), "steps": [
        {"name": n, "state": "done", "detail": ""} for n in ("preflight", "backup", "pull", "setup")] + [
        {"name": "restart", "state": "running", "detail": ""}, {"name": "verify", "state": "pending", "detail": ""}]})
    done = update_apply.finish(update_apply.Hooks(verify=lambda c: {"ok": True, "problems": [], "detail": "ok"}))
    assert done["state"] == "done"
    assert {s["name"]: s["state"] for s in done["steps"]}["restart"] == "done"


def test_check_running_finds_wrong_commit_and_failed_or_pending_migrations():
    ok_mig = {"state": "ok", "migrations": [{"id": "0001", "state": "applied"}]}
    assert update_apply.check_running("abc1234", {"git_commit": "abc1234"}, ok_mig) == []
    assert update_apply.check_running("abc1234def0", {"git_commit": "abc1234"}, ok_mig) == []  # short vs long
    assert "expected abc1234" in update_apply.check_running("abc1234", {"git_commit": "0000000"}, ok_mig)[0]
    failed = update_apply.check_running("abc1234", {"git_commit": "abc1234"}, {"state": "failed", "migrations": [{"id": "0042", "state": "failed"}]})
    assert "Migration 0042 failed" in failed[0]
    assert "pending" in update_apply.check_running(None, {"git_commit": "x"}, {"state": "pending", "migrations": []})[0]
    assert update_apply.check_running(None, {"git_commit": "x"}, None) == ["The migration status could not be read."]
    assert update_apply.same_commit("abc", "abc") is False  # too short to be sure


def test_verify_talks_to_the_local_backend_without_a_proxy(monkeypatch):
    """Regression: urllib used the system/corporate proxy for 127.0.0.1, so the check after the restart could hang or fail."""
    import http.server
    import threading

    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            body = {"/api/admin/version": {"git_commit": "abc1234"},
                    "/api/admin/migrations": {"state": "ok", "migrations": []},
                    "/api/index/health": {"indexed": 1, "total_notes": 1, "failed": 0}}.get(self.path)
            self.send_response(200 if body else 404)
            self.end_headers()
            self.wfile.write(json.dumps(body or {}).encode())

        def log_message(self, *a):
            pass

    server = http.server.HTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        monkeypatch.setenv("BACKEND_PORT", str(server.server_address[1]))
        monkeypatch.setenv("http_proxy", "http://127.0.0.1:9")
        monkeypatch.setenv("HTTP_PROXY", "http://127.0.0.1:9")
        monkeypatch.setenv("no_proxy", "")
        out = update_apply._verify("abc1234")
        assert out["ok"] is True, out
    finally:
        server.shutdown()


def test_cli_has_the_restart_helper_command(env, monkeypatch):
    seen = []
    monkeypatch.setattr(update_apply, "restart_and_finish", lambda delay=0: seen.append(delay) or {"state": "done"})
    assert update_apply._cli(["restart-finish", "--delay", "0"]) == 0 and seen == [0.0]


def _fake_script(env, body):
    script = os.path.join(env["running"], "scripts", "bublex.sh")
    os.makedirs(os.path.dirname(script), exist_ok=True)
    with open(script, "w") as f:
        f.write("#!/bin/sh\n" + body + "\n")
    os.chmod(script, 0o755)
    return script


def test_restart_helper_runs_the_real_script_per_service(env):
    """End to end with a stand-in bublex.sh in a throwaway clone: one call per service, in order, logged."""
    push_new(env)
    marker = os.path.join(str(env["tmp"]), "calls.txt")
    _fake_script(env, f'echo "$1 $2" >> {marker}; echo "Backend ready"')
    update_apply.run_apply(hooks=update_apply.Hooks(setup=lambda: None, restart=lambda f: os.getpid(),
                                                    verify=lambda c: {"ok": True, "problems": [], "detail": ""}))
    hooks = update_apply.Hooks(restart_service=update_apply._restart_service, verify=lambda c: {"ok": True, "problems": [], "detail": "ok"})
    done = update_apply.restart_and_finish(hooks, delay=0)
    assert done["state"] == "done", done.get("error")
    assert open(marker).read().split("\n")[:2] == ["restart backend", "restart frontend"]


def test_a_hanging_restart_script_fails_the_backend_step_and_skips_the_frontend(env, monkeypatch):
    push_new(env)
    marker = os.path.join(str(env["tmp"]), "calls.txt")
    _fake_script(env, f'echo "$1 $2" >> {marker}; echo "Waiting for the lock"; sleep 30')
    monkeypatch.setattr(update_apply, "RESTART_TIMEOUT", 2)
    update_apply.run_apply(hooks=update_apply.Hooks(setup=lambda: None, restart=lambda f: os.getpid(),
                                                    verify=lambda c: {"ok": True, "problems": [], "detail": ""}))
    hooks = update_apply.Hooks(restart_service=update_apply._restart_service, verify=lambda c: {"ok": True, "problems": [], "detail": ""})
    result = update_apply.restart_and_finish(hooks, delay=0)
    assert result["state"] == "failed" and result["failed_step"] == "restart_backend"
    assert "Restarting the backend failed" in result["error"] and "Waiting for the lock" in result["error"]
    assert open(marker).read().strip() == "restart backend"  # the frontend was not touched after the failure


def test_status_is_mirrored_to_the_run_folder_for_the_dev_server(env):
    """While the new backend is down, the frontend dev server serves <repo>/.run/update-status.json, so a failed
    restart is shown instead of an endless wait."""
    import json
    import os

    run_dir = os.path.join(env["running"], ".run")
    os.makedirs(run_dir, exist_ok=True)
    job = update_apply.Job(env["backups"], job_id="mirror1")
    job.step("restart_backend", "failed", "did not finish within 60 seconds")
    job.data["state"] = "failed"
    job.save()
    mirrored = json.load(open(os.path.join(run_dir, "update-status.json")))
    assert mirrored["job_id"] == "mirror1" and mirrored["state"] == "failed"
    assert any(s["name"] == "restart_backend" and s["state"] == "failed" for s in mirrored["steps"])
    # no .run folder (e.g. a Homebrew install): nothing is written there, the real status file still is
    import shutil
    shutil.rmtree(run_dir)
    job.save()
    assert not os.path.exists(run_dir) and os.path.exists(update_apply.status_path(env["backups"]))
