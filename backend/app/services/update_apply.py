"""Update now (#136): one safe update path for the REST API and the terminal.

Steps (a failed step stops everything after it):

1. preflight   changes nothing: git install, branch ``main``, clean tree, fast-forward, no other update,
               free disk space, writable backup folder
2. backup      SQLite (online ``.backup`` + integrity check) AND the Milvus Lite file into
               ``<backup folder>/pre-update/<yyyy-mm-dd_hhmmss>_<commit>/`` (encrypted like other backups
               when backup encryption is on). If this fails the update does not run.
3. pull        ``git pull --ff-only`` (never merge, reset, stash or force)
4. setup       ``./scripts/bublex.sh setup`` only when ``backend/requirements.txt`` or
               ``frontend/package-lock.json`` changed (time limit ``SETUP_TIMEOUT``)
5. restart_backend / restart_frontend
               both services, one after the other, from a detached helper (``restart-finish``), because the
               process that started the update dies with the restart. Migrations run at start. Each has a
               time limit (``RESTART_TIMEOUT``).
6. verify      new commit is running, no failed or pending migration, index health, note and activity counts

The state is written to ``<backup folder>/pre-update/update-status.json`` so it survives the restart.
Every step records ``started_at``, ``timeout_s`` and, while it runs, a heartbeat (``elapsed_s`` and the last line
of its output), so the app can show that it is alive. A step that overruns its limit is stopped and reported as
failed with its name; ``read_status`` also reports a step as failed when its process died or it is far past its
limit, so nothing waits forever. The detached helper is
``python -m app.services.update_apply restart-finish``; ``finish`` (verification only) stays for helpers started by
older versions.

Command line (same code as the REST API)::

    python -m app.services.update_apply plan  --json
    python -m app.services.update_apply apply --yes --json [--no-restart]

``apply`` prints one JSON object per line (``{"event":"step",...}``) and a last ``{"event":"result",...}``.
Exit code 0 ok, 1 failed after starting, 2 blocked by the preflight (nothing changed).
"""
import argparse
import json
import logging
import os
import shlex
import shutil
import sqlite3
from urllib.parse import quote
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from app import config, version
from app.db_backup import (
    BackupError,
    backup_file_best_effort,
    backup_sqlite,
    resolve_milvus_path,
    resolve_sqlite_path,
    verify_sqlite,
)
from app.services import backup_service, install_method, safe_git, update_check

logger = logging.getLogger(__name__)

REMOTE = update_check.REMOTE
BRANCH = update_check.BRANCH
DEPENDENCY_FILES = ["backend/requirements.txt", "frontend/package-lock.json"]
STEP_NAMES = ["preflight", "backup", "pull", "setup", "restart_backend", "restart_frontend", "verify"]
RESTART_STEPS = ["restart_backend", "restart_frontend"]
STATUS_FILE = "update-status.json"
MIRROR_FILE = "update-status.json"  # copy in <repo>/.run for the frontend dev server while the backend is down
STALE_AFTER_SECONDS = 30 * 60  # a "running" state older than this is a dead job, not a running one
RESTART_DELAY_SECONDS = 3
VERIFY_TIMEOUT_SECONDS = 180
SETUP_TIMEOUT = 15 * 60  # pip + npm install; a stuck install is stopped, the old dependencies stay
RESTART_TIMEOUT = 60  # one service: stop, start, wait until it answers (the owner's limit: a restart takes at most a minute)
SERVICE_WAIT = 50  # bublex.sh waits this long for the backend to answer, so it reports first, inside RESTART_TIMEOUT
HEARTBEAT_SECONDS = 3
STEP_GRACE_SECONDS = 120  # read_status: a step this far past its limit is dead, even if nobody marked it
FETCH_APPLY_TIMEOUT = 180  # seconds for the network part of the update (git fetch)
MERGE_TIMEOUT = 60  # seconds for the local fast-forward
STEPS_TEXT = [
    "Preflight checks (nothing is changed)",
    "Back up the SQLite database and the vector store",
    "git fetch, then fast-forward only (never a merge, reset or force)",
    "./scripts/bublex.sh setup (only if a dependency file changed)",
    "Restart the backend, then the frontend (migrations run at start)",
    "Verify the new version, the migrations and the counts",
]

_job_lock = threading.Lock()


class UpdateBlocked(Exception):
    """The preflight found blockers; nothing was changed."""

    def __init__(self, blockers: List[str]):
        super().__init__("; ".join(blockers))
        self.blockers = blockers


class UpdateFailed(Exception):
    """A step failed after the update started."""


# ------------------------------------------------------------------ small helpers

def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _repo() -> Path:
    return Path(version._REPO_ROOT)


def _run_git(*args: str, timeout: int = 60) -> safe_git.GitResult:
    """git in the Bublex folder through the safe runner (no prompts, stalls end, hard time limit)."""
    return safe_git.run_git(*args, cwd=_repo(), timeout=timeout)


def _git_out(*args: str, timeout: int = 20) -> Optional[str]:
    done = _run_git(*args, timeout=timeout)
    return done.stdout.strip() if done.ok else None


def _index_locked() -> bool:
    """A leftover or running git process holds ``.git/index.lock``: a merge would fail or wait."""
    return (_repo() / ".git" / "index.lock").exists()


def _short_head() -> Optional[str]:
    return _git_out("rev-parse", "--short", "HEAD")


def backup_settings() -> Dict[str, Any]:
    """Backup folder and encryption switch from Settings -> Backup & Scheduler (config defaults without a row)."""
    directory, encrypt = config.BACKUP_DIR, False
    try:
        from app.database import SessionLocal
        from app.models.backup_settings import BackupSettings

        db = SessionLocal()
        try:
            row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
            if row is not None:
                directory = row.backup_directory or directory
                encrypt = bool(row.encrypt_backups)
        finally:
            db.close()
    except Exception as exc:  # noqa: BLE001 - table missing before migrations: use the defaults
        logger.info("Backup settings not readable, using defaults: %s", exc.__class__.__name__)
    return {"directory": backup_service.resolve_backup_dir(directory), "encrypt": encrypt}


def counts() -> Dict[str, Optional[int]]:
    """Notes and activities straight from the SQLite file (works without a running backend)."""
    result: Dict[str, Optional[int]] = {"notes": None, "activities": None}
    try:
        conn = sqlite3.connect(f"file:{quote(Path(resolve_sqlite_path()).as_posix())}?mode=ro", uri=True, timeout=10)  # quoted: a path may contain ? # or %
    except sqlite3.Error:
        return result
    try:
        for key, table in (("notes", "notes"), ("activities", "action_items")):
            try:
                result[key] = conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]
            except sqlite3.Error:
                pass
    finally:
        conn.close()
    return result


def free_bytes(path: str) -> int:
    """Free space of the disk that holds ``path`` (or its nearest existing parent)."""
    probe = Path(path)
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    return shutil.disk_usage(str(probe)).free


def _writable(path: str) -> bool:
    probe = Path(path)
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    return probe.is_dir() and os.access(str(probe), os.W_OK | os.X_OK)


def _size(path: str) -> int:
    total = 0
    for suffix in ("", "-wal"):
        try:
            total += os.path.getsize(path + suffix)
        except OSError:
            pass
    return total


def status_path(backup_dir: Optional[str] = None) -> Path:
    return Path(backup_dir or backup_settings()["directory"]) / "pre-update" / STATUS_FILE


# ------------------------------------------------------------------ status file

def _empty_status() -> Dict[str, Any]:
    return {
        "state": "idle", "job_id": None, "steps": [], "backup": {"directory": None, "files": []},
        "before": None, "after": None, "error": None, "updated_at": None,
    }


def read_status(backup_dir: Optional[str] = None) -> Dict[str, Any]:
    """The persisted state; ``idle`` when there is none. A dead "running" job is reported as failed."""
    path = status_path(backup_dir)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return _empty_status()
    status = {**_empty_status(), **data}
    pid = status.get("pid")
    if status["state"] == "running" and isinstance(pid, int) and not _alive(pid):
        # "restarting" is excluded on purpose: a detached helper finishes that part after the backend process is gone
        status["state"] = "failed"
        status["error"] = status.get("error") or "The update process ended before it finished. Your data is in the backup shown below; check the app, then try again."
    helper = status.get("helper_pid")
    if status["state"] == "restarting" and isinstance(helper, int) and not _alive(helper):
        status["state"] = "failed"
        step = _running_step(status) or "restart"
        status["error"] = status.get("error") or (
            f"The restart helper ended during the step '{step}' before it finished. Check the app with "
            "./scripts/bublex.sh status (or the menu bar app) and start it if needed. Your data is in the backup shown below.")
    if status["state"] in ("running", "restarting"):
        overdue = _overdue_step(status)
        if overdue:
            status["state"] = "failed"
            status["error"] = status.get("error") or (
                f"The step '{overdue['name']}' did not finish within {_minutes(overdue.get('timeout_s'))} and is treated as failed. "
                "Check the app with ./scripts/bublex.sh status. Your data is in the backup shown below.")
    if status["state"] in ("running", "restarting") and _age_seconds(status.get("updated_at")) > STALE_AFTER_SECONDS:
        status["state"] = "failed"
        status["error"] = status.get("error") or "The update stopped without finishing (no progress for 30 minutes)."
    return status


def _running_step(status: Dict[str, Any]) -> Optional[str]:
    return next((s.get("name") for s in status.get("steps") or [] if s.get("state") == "running"), None)


def _overdue_step(status: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """A running step whose limit (plus a grace period) is over: its process is stuck or gone."""
    for s in status.get("steps") or []:
        limit = s.get("timeout_s")
        if s.get("state") == "running" and isinstance(limit, (int, float)) and _age_seconds(s.get("started_at")) > limit + STEP_GRACE_SECONDS:
            return s
    return None


def _minutes(seconds: Any) -> str:
    if not isinstance(seconds, (int, float)):
        return "its time limit"
    return f"{int(seconds)} seconds" if seconds < 120 else f"{int(round(seconds / 60))} minutes"


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def _age_seconds(stamp: Optional[str]) -> float:
    if not stamp:
        return float("inf")
    try:
        then = datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    except ValueError:
        return float("inf")
    return (datetime.now(timezone.utc) - then).total_seconds()


def is_running(backup_dir: Optional[str] = None) -> bool:
    return _job_lock.locked() or read_status(backup_dir)["state"] in ("running", "restarting")


class Job:
    """In-memory view of one update that is saved to the status file after every change."""

    def __init__(self, backup_dir: str, emit: Optional[Callable[[Dict[str, Any]], None]] = None, job_id: Optional[str] = None):
        self.path = status_path(backup_dir)
        self.emit = emit
        self.data = _empty_status()
        self.data["job_id"] = job_id or uuid.uuid4().hex[:12]
        self.data["pid"] = os.getpid()  # so a job whose process died is not shown as running forever
        self.data["steps"] = [{"name": n, "state": "pending", "detail": ""} for n in STEP_NAMES]

    def save(self) -> None:
        self.data["updated_at"] = _now()
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.data, indent=2), encoding="utf-8")
        os.replace(tmp, self.path)
        self._mirror()

    def _mirror(self) -> None:
        """A copy in ``<repo>/.run/update-status.json``: when the new backend does not come up, the frontend dev server
        serves this file (``/__bublex/update-status``), so the update window can still show which step failed."""
        try:
            run_dir = _repo() / ".run"
            if run_dir.is_dir():
                tmp = run_dir / (MIRROR_FILE + ".tmp")
                tmp.write_text(json.dumps(self.data, indent=2), encoding="utf-8")
                os.replace(tmp, run_dir / MIRROR_FILE)
        except OSError:  # the copy is a convenience; the real status file above is what counts
            pass

    def step(self, name: str, state: str, detail: str = "", timeout: Optional[int] = None) -> None:
        if not any(s["name"] == name for s in self.data["steps"]):
            # a status file written by an older version has other step names: add the missing one
            self.data["steps"].append({"name": name, "state": "pending", "detail": ""})
        for s in self.data["steps"]:
            if s["name"] == name:
                if state == "running" and s["state"] != "running":
                    s["started_at"], s["elapsed_s"] = _now(), 0
                    s.pop("finished_at", None)
                if timeout is not None:
                    s["timeout_s"] = timeout
                if state in ("done", "failed"):
                    s["finished_at"] = _now()
                    if s.get("started_at"):
                        s["elapsed_s"] = int(_age_seconds(s["started_at"]))
                s["state"], s["detail"] = state, detail
        self.save()
        if self.emit:
            self.emit({"event": "step", "name": name, "state": state, "detail": detail})

    def heartbeat(self, name: str, elapsed: float, last_line: str = "") -> None:
        """Proof of life for a long step: seconds so far and the last output line, saved to the status file."""
        for s in self.data["steps"]:
            if s["name"] == name:
                s["elapsed_s"] = int(elapsed)
                if last_line:
                    s["last_output"] = last_line[-200:]
        self.save()

    def set_state(self, state: str, error: Optional[str] = None) -> None:
        self.data["state"] = state
        if error is not None:
            self.data["error"] = error
        self.save()

    @classmethod
    def load(cls, backup_dir: str) -> "Job":
        job = cls.__new__(cls)
        job.path = status_path(backup_dir)
        job.emit = None
        job.data = read_status(backup_dir)
        return job


# ------------------------------------------------------------------ plan

def build_plan() -> Dict[str, Any]:
    """Preflight. Changes nothing in the working tree (a ``git fetch`` only updates ``.git``)."""
    method = install_method.detect()
    info = version.git_info()
    settings = backup_settings()
    directory = settings["directory"]
    plan: Dict[str, Any] = {
        "install_method": method["method"],
        "can_apply": False,
        "blockers": [],
        "current": {"version": version.BACKEND_VERSION, "commit": info["commit"], "branch": info["branch"]},
        "target": {"commit": None, "behind_count": 0},
        "dependency_files_changed": [],
        "backup": {"directory": directory, "will_write": [], "free_bytes": 0, "encrypted": False},
        "steps": list(STEPS_TEXT),
        "upgrade_command": method["upgrade_command"],
    }
    blockers: List[str] = plan["blockers"]

    if method["method"] == "homebrew":
        blockers.append(f"This is a Homebrew install. Update with: {method['upgrade_command']}")
    elif method["method"] == "docker":
        blockers.append(f"This Bublex runs in a container. Update it on the machine that runs the container with: {method['upgrade_command']}")
    elif method["method"] != "git":
        blockers.append("This copy is not a git checkout with an 'origin' remote, so it cannot update itself. Follow the manual steps.")

    stamp_dir = ""
    if method["method"] == "git":
        _git_checks(plan, blockers)
        head = _short_head() or info["commit"] or "unknown"
        stamp_dir = os.path.join(directory, "pre-update", f"{datetime.now().strftime('%Y-%m-%d_%H%M%S')}_{head}")

    passphrase = None
    if settings["encrypt"]:
        plan["backup"]["encrypted"] = True
        passphrase, _src = backup_service.load_passphrase()
        if not passphrase:
            blockers.append("Backup encryption is on but no passphrase is available (BUBLEX_BACKUP_PASSPHRASE or the key file), so no backup can be written.")
    suffix = backup_service.ENCRYPTED_SUFFIX if settings["encrypt"] else ""
    sqlite_path, milvus_path = resolve_sqlite_path(), resolve_milvus_path()
    if stamp_dir:
        plan["backup"]["will_write"] = [os.path.join(stamp_dir, "notes.db" + suffix)]
        if os.path.exists(milvus_path):
            plan["backup"]["will_write"].append(os.path.join(stamp_dir, "milvus_lite.db" + suffix))
    if not os.path.exists(sqlite_path):
        blockers.append(f"The SQLite database was not found: {sqlite_path}")

    needed = int((_size(sqlite_path) + (_size(milvus_path) if os.path.exists(milvus_path) else 0)) * 1.3) + 16 * 1024 * 1024
    plan["backup"]["free_bytes"] = free_bytes(directory)
    if not _writable(directory):
        blockers.append(f"The backup folder is not writable: {directory}")
    elif plan["backup"]["free_bytes"] < needed:
        blockers.append(f"Not enough free disk space for the backup in {directory}: {plan['backup']['free_bytes']} bytes free, about {needed} needed.")

    if is_running(directory):
        blockers.append("Another update is already running.")

    plan["can_apply"] = not blockers
    return plan


def _git_checks(plan: Dict[str, Any], blockers: List[str]) -> None:
    if not update_check.network_allowed():
        # plan would use a stale origin/main while apply pulls from the network: do not let them disagree
        blockers.append("The network switch BUBLEX_UPDATE_CHECK_NETWORK is off, so the update cannot fetch. Remove it to update.")
        return
    if update_check.network_allowed():
        target = update_check.remote_host_port(_git_out("remote", "get-url", REMOTE))
        if target and not update_check.reachable(*target):
            blockers.append(f"The git server {target[0]} is not reachable (offline, or the VPN is off), so the update cannot be fetched. Try again when it is.")
            return
        try:
            fetched = _run_git("fetch", "--quiet", REMOTE, BRANCH, timeout=update_check.FETCH_TIMEOUT)
            if fetched.timed_out:
                blockers.append(f"The git server did not answer within {update_check.FETCH_TIMEOUT} seconds. Try again later.")
                return
            if fetched.returncode != 0:
                blockers.append(f"Could not fetch '{REMOTE}'. Offline, or the remote needs a login.")
                return
        except Exception:  # noqa: BLE001
            blockers.append(f"Could not fetch '{REMOTE}'.")
            return
    if _index_locked():
        blockers.append("Another git process is working in the Bublex folder (.git/index.lock exists). Close it, or remove the lock file if no git is running.")
    branch = _git_out("rev-parse", "--abbrev-ref", "HEAD")
    if branch != BRANCH:
        blockers.append(f"The branch is '{branch}', not '{BRANCH}'. Switch to {BRANCH} first.")
    if _git_out("status", "--porcelain", "--untracked-files=no"):
        blockers.append("The working tree has uncommitted changes. Commit or discard them first.")
    target = _git_out("rev-parse", "--short", f"refs/remotes/{REMOTE}/{BRANCH}")
    if not target:
        blockers.append(f"'{REMOTE}/{BRANCH}' was not found.")
        return
    plan["target"]["commit"] = target
    if _run_git("merge-base", "--is-ancestor", "HEAD", f"{REMOTE}/{BRANCH}").returncode != 0:
        blockers.append(f"The pull would not be a fast-forward ({REMOTE}/{BRANCH} does not contain your commits). Resolve it by hand.")
        return
    behind = int(_git_out("rev-list", "--count", f"HEAD..{REMOTE}/{BRANCH}") or 0)
    plan["target"]["behind_count"] = behind
    if behind == 0:
        blockers.append("Already up to date: there is nothing to pull.")
    changed = _git_out("diff", "--name-only", "HEAD", f"{REMOTE}/{BRANCH}", "--", *DEPENDENCY_FILES) or ""
    plan["dependency_files_changed"] = [f for f in DEPENDENCY_FILES if f in changed.splitlines()]


# ------------------------------------------------------------------ injectable heavy parts

def _log_dir() -> Path:
    run_dir = _repo() / ".run"
    return run_dir if run_dir.is_dir() else Path(backup_settings()["directory"]) / "pre-update"


def _last_line(path: Path) -> str:
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            f.seek(max(0, f.tell() - 4096))
            lines = [l.strip() for l in f.read().decode("utf-8", "replace").splitlines() if l.strip()]
    except OSError:
        return ""
    # strip colour codes bublex.sh may print
    import re
    return re.sub(r"\x1b\[[0-9;]*m", "", lines[-1]) if lines else ""


def _tail(path: Path, chars: int = 400) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace").strip()[-chars:]
    except OSError:
        return ""


def run_bounded(args: List[str], *, timeout: int, label: str, log_name: str,
                job: Optional["Job"] = None, step: Optional[str] = None, kill_group: bool = True,
                cwd: Optional[Path] = None, env: Optional[Dict[str, str]] = None) -> None:
    """Run a command with a hard time limit and a heartbeat in the status file.

    Output goes to ``<.run>/<log_name>``. On timeout the command is stopped (its whole process group with
    ``kill_group``, e.g. pip and npm below ``bublex.sh setup``; only the script itself for a restart, so a
    service it already started keeps running) and ``UpdateFailed`` names the step and the last output line."""
    log_path = _log_dir() / log_name
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with open(log_path, "ab") as log:
        log.write(f"\n--- {_now()} {' '.join(args)}\n".encode())
        log.flush()
        proc = subprocess.Popen(args, cwd=str(cwd or _repo()), env={**os.environ, **env} if env else None, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                                start_new_session=True, close_fds=True)
        started = time.monotonic()
        last_beat = 0.0
        while True:
            try:
                proc.wait(timeout=1)
                break
            except subprocess.TimeoutExpired:
                pass
            elapsed = time.monotonic() - started
            if job is not None and step and elapsed - last_beat >= HEARTBEAT_SECONDS:
                last_beat = elapsed
                job.heartbeat(step, elapsed, _last_line(log_path))
            if elapsed > timeout:
                _stop(proc, kill_group)
                raise UpdateFailed(
                    f"{label} did not finish within {_minutes(timeout)} and was stopped. "
                    f"Last output: {_last_line(log_path) or '(none)'}. Full log: {log_path}")
    if proc.returncode != 0:
        raise UpdateFailed(f"{label} failed (exit code {proc.returncode}): {_tail(log_path)} (log: {log_path})")


def _stop(proc: subprocess.Popen, kill_group: bool) -> None:
    import signal

    def send(sig: int) -> None:
        try:
            if kill_group:
                os.killpg(proc.pid, sig)
            else:
                proc.send_signal(sig)
        except (ProcessLookupError, PermissionError):
            pass

    send(signal.SIGTERM)
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        send(signal.SIGKILL)
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            pass


def _script() -> str:
    return str(_repo() / "scripts" / "bublex.sh")


def _run_setup(job: Optional["Job"] = None) -> None:
    run_bounded([_script(), "setup"], timeout=SETUP_TIMEOUT, label="Installing dependencies (./scripts/bublex.sh setup)",
                log_name="update-setup.log", job=job, step="setup", kill_group=True)


def _restart_service(service: str, job: Optional["Job"] = None) -> None:
    """``bublex.sh restart backend|frontend`` with a time limit. Never kills the process group: the service
    started by the script lives in it."""
    run_bounded([_script(), "restart", service], timeout=RESTART_TIMEOUT, label=f"Restarting the {service}",
                log_name="update-restart.log", job=job, step=f"restart_{service}", kill_group=False,
                env={"BUBLEX_BACKEND_TIMEOUT": str(SERVICE_WAIT)})


def _restart_commands(frontend: bool) -> str:
    script = shlex.quote(_script())
    # always everything (backend and frontend), whatever changed: a half-restarted app confuses more than it saves
    return f"{script} restart"


def _restart_detached(frontend: bool) -> Optional[int]:
    """Start a helper in its own session: it restarts the backend, then the frontend, then verifies
    (``restart-finish``). Returns its pid so ``read_status`` can tell when it died."""
    backend_dir = _repo() / "backend"
    args = [sys.executable, "-m", "app.services.update_apply", "restart-finish", "--delay", str(RESTART_DELAY_SECONDS)]
    run_dir = _repo() / ".run"
    log = open(run_dir / "update-helper.log", "ab") if run_dir.is_dir() else subprocess.DEVNULL
    proc = subprocess.Popen(args, cwd=str(backend_dir), start_new_session=True,
                            stdin=subprocess.DEVNULL, stdout=log, stderr=log, close_fds=True)
    return getattr(proc, "pid", None)


def _restart_now(frontend: bool) -> None:
    done = subprocess.run(["/bin/sh", "-c", _restart_commands(frontend)], cwd=_repo(), capture_output=True, text=True,
                          timeout=2 * RESTART_TIMEOUT)
    if done.returncode != 0:
        raise UpdateFailed(f"restart failed: {(done.stderr or done.stdout).strip()[-400:]}")


_NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # local address: never through a proxy


def _http_json(path: str) -> Any:
    port = os.getenv("BACKEND_PORT", "8000")
    request = urllib.request.Request(f"http://127.0.0.1:{port}{path}")
    try:  # with a login required, this helper uses the local helper token (services/auth_service.py)
        from app.services import auth_service

        token = auth_service.ensure_local_token() if (auth_service.password_set() or auth_service.env_mode() == "required") else None
        if token:
            request.add_header("Authorization", f"Bearer {token}")
    except Exception:  # noqa: BLE001 - the check then answers 401 and is reported as a failed verification
        pass
    with _NO_PROXY.open(request, timeout=5) as resp:
        return json.loads(resp.read().decode("utf-8"))


def same_commit(a: Optional[str], b: Optional[str]) -> bool:
    """Short and long hashes of the same commit match (``abc1234`` vs ``abc1234def...``)."""
    if not a or not b:
        return False
    n = min(len(a), len(b))
    return n >= 7 and a[:n] == b[:n]


def check_running(expected_commit: Optional[str], ver: Dict[str, Any], mig: Optional[Dict[str, Any]]) -> List[str]:
    """Problems with a restarted backend: wrong commit, failed or pending migrations. Empty = fine."""
    problems: List[str] = []
    if expected_commit and not same_commit(ver.get("git_commit"), expected_commit):
        problems.append(f"The backend runs {ver.get('git_commit')}, expected {expected_commit}: it was not restarted with the new code.")
    if mig is None:
        problems.append("The migration status could not be read.")
    else:
        failed = [m.get("id") for m in mig.get("migrations") or [] if m.get("state") == "failed"]
        if failed:
            problems.append(f"Migration {', '.join(map(str, failed))} failed. Open Settings > Admin > Migrations; the backup taken before it is shown there.")
        elif mig.get("state") != "ok":
            problems.append(f"Migrations are '{mig.get('state')}', not all applied.")
    return problems


def _verify(expected_commit: Optional[str], job: Optional["Job"] = None) -> Dict[str, Any]:
    """Wait for the restarted backend and check it. Returns ``{"ok", "problems", "detail"}``."""
    started = time.monotonic()
    ver = None
    while time.monotonic() - started < VERIFY_TIMEOUT_SECONDS:
        try:
            ver = _http_json("/api/admin/version")
            break
        except Exception:  # noqa: BLE001 - still starting
            if job is not None:
                job.heartbeat("verify", time.monotonic() - started, "waiting for the backend to answer")
            time.sleep(2)
    if ver is None:
        return {"ok": False, "problems": [f"The backend did not answer within {_minutes(VERIFY_TIMEOUT_SECONDS)} after the restart."], "detail": ""}
    try:
        mig = _http_json("/api/admin/migrations")
    except Exception:  # noqa: BLE001
        mig = None
    problems = check_running(expected_commit, ver, mig)
    health = ""
    try:
        h = _http_json("/api/index/health")
        health = f"index: {h.get('indexed')}/{h.get('total_notes')} notes indexed, {h.get('failed')} failed"
    except Exception as exc:  # noqa: BLE001 - informational only
        health = f"index health not readable ({exc.__class__.__name__})"
    return {"ok": not problems, "problems": problems, "detail": f"commit {ver.get('git_commit')}; migrations ok; {health}"}


@dataclass
class Hooks:
    """The parts that touch the machine; tests replace them so nothing is installed or restarted.

    ``setup``, ``restart_service`` and ``verify`` may take the ``Job`` as keyword ``job`` to report a heartbeat
    (see ``_call``); test doubles without it work too."""
    setup: Callable[..., None] = _run_setup
    restart: Callable[[bool], Any] = _restart_detached  # API: detached helper (returns its pid)
    verify: Callable[..., Dict[str, Any]] = _verify
    detached_restart: bool = True
    # one service at a time (backend, frontend); None = ``restart`` restarts both in one go
    restart_service: Optional[Callable[..., None]] = None


api_hooks = Hooks(restart_service=_restart_service)
cli_hooks = Hooks(restart=_restart_now, detached_restart=False, restart_service=_restart_service)


def _call(fn: Callable[..., Any], *args: Any, job: Optional["Job"] = None) -> Any:
    """Pass the job to hooks that accept it (heartbeat); plain test doubles are called without it."""
    import inspect

    try:
        params = inspect.signature(fn).parameters
    except (TypeError, ValueError):
        params = {}
    if "job" in params:
        return fn(*args, job=job)
    return fn(*args)


# ------------------------------------------------------------------ the update

def _backup_both(job: Job, plan: Dict[str, Any]) -> None:
    settings = backup_settings()
    stamp_dir = os.path.dirname(plan["backup"]["will_write"][0])
    passphrase = None
    if settings["encrypt"]:
        passphrase, _src = backup_service.load_passphrase()
        if not passphrase:
            raise UpdateFailed("Backup encryption is on but no passphrase is available.")
    suffix = backup_service.ENCRYPTED_SUFFIX if passphrase else ""
    job.data["backup"]["directory"] = stamp_dir
    job.save()
    os.makedirs(stamp_dir, exist_ok=True)
    files: List[Dict[str, Any]] = []
    try:
        sqlite_dest = os.path.join(stamp_dir, "notes.db" + suffix)
        if passphrase:
            backup_service.backup_sqlite_encrypted(resolve_sqlite_path(), sqlite_dest, passphrase)
        else:
            backup_sqlite(resolve_sqlite_path(), sqlite_dest)
            verify_sqlite(sqlite_dest)
        files.append({"path": sqlite_dest, "size": os.path.getsize(sqlite_dest)})
        milvus = resolve_milvus_path()
        if os.path.exists(milvus):
            milvus_dest = os.path.join(stamp_dir, "milvus_lite.db" + suffix)
            if passphrase:
                backup_service.backup_file_encrypted(milvus, milvus_dest, passphrase)
            else:
                backup_file_best_effort(milvus, milvus_dest)
            files.append({"path": milvus_dest, "size": os.path.getsize(milvus_dest)})
    except (BackupError, OSError) as exc:
        raise UpdateFailed(f"The backup failed, so nothing was updated: {exc}") from exc
    job.data["backup"]["files"] = files
    job.save()


def restore_hint(job_data: Dict[str, Any]) -> str:
    directory = (job_data.get("backup") or {}).get("directory")
    if not directory:
        return "No backup was written; nothing was changed."
    return (f"Your backup is in {directory}. To restore it use backend/scripts/restore_database.py or "
            "Settings > Backup & Scheduler > Restore.")


def run_apply(emit: Optional[Callable[[Dict[str, Any]], None]] = None, hooks: Optional[Hooks] = None,
              restart: bool = True, plan: Optional[Dict[str, Any]] = None, job: Optional[Job] = None,
              job_id: Optional[str] = None) -> Dict[str, Any]:
    """Run the whole update. Raises ``UpdateBlocked`` before anything changes; otherwise returns the final status."""
    hooks = hooks or api_hooks
    plan = plan or build_plan()
    if not plan["can_apply"]:
        raise UpdateBlocked(plan["blockers"])
    job = job or Job(plan["backup"]["directory"], emit, job_id=job_id)
    job.data["before"] = {"commit": plan["current"]["commit"], **counts()}
    job.data["backup"]["directory"] = os.path.dirname(plan["backup"]["will_write"][0])
    job.set_state("running")
    try:
        job.step("preflight", "done", "all checks passed")
        job.step("backup", "running", f"writing to {job.data['backup']['directory']}")
        _backup_both(job, plan)
        job.step("backup", "done", ", ".join(f"{os.path.basename(f['path'])} ({f['size']} bytes)" for f in job.data["backup"]["files"]))

        job.step("pull", "running")
        old_head = _git_out("rev-parse", "HEAD")
        # Not `git pull`: the network part (fetch) can be stopped at any time without leaving a half-updated
        # working tree, and the file part (merge --ff-only) is local and fast.
        if _index_locked():
            raise UpdateFailed("Another git process is working in the Bublex folder (.git/index.lock exists). Nothing was changed. Close it, or remove the lock file if no git is running, and try again.")
        fetched = _run_git("fetch", "--quiet", REMOTE, BRANCH, timeout=FETCH_APPLY_TIMEOUT)
        if fetched.timed_out:
            raise UpdateFailed(f"git fetch did not finish within {FETCH_APPLY_TIMEOUT} seconds and was stopped (offline, VPN off or the git server is stuck). Nothing was changed; try again later.")
        if not fetched.ok:
            raise UpdateFailed(f"git fetch failed, nothing was changed: {fetched.text()[-400:]}")
        pulled = _run_git("merge", "--ff-only", f"{REMOTE}/{BRANCH}", timeout=MERGE_TIMEOUT)
        if pulled.timed_out:
            raise UpdateFailed(f"git merge --ff-only did not finish within {MERGE_TIMEOUT} seconds and was stopped. Check the Bublex folder with git status before you try again.")
        if not pulled.ok:
            raise UpdateFailed(f"git merge --ff-only failed: {pulled.text()[-400:]}")
        new_commit = _short_head()
        job.step("pull", "done", f"now at {new_commit}")

        # decide from what the pull REALLY brought in (it fetches again and may land newer commits than the plan saw)
        if old_head:
            changed = (_git_out("diff", "--name-only", old_head, "HEAD", "--", *DEPENDENCY_FILES) or "").splitlines()
            deps = [f for f in DEPENDENCY_FILES if f in changed]
        else:
            deps = plan["dependency_files_changed"]
        job.data["dependency_files_changed"] = deps
        job.data["target_commit"] = new_commit
        if deps:
            job.step("setup", "running", ", ".join(deps), timeout=SETUP_TIMEOUT)
            _call(hooks.setup, job=job)
            job.step("setup", "done", "dependencies installed: " + ", ".join(deps))
        else:
            job.step("setup", "done", "skipped: no dependency file changed")

        frontend = "frontend/package-lock.json" in deps
        if not restart:
            for name in RESTART_STEPS:
                job.step(name, "done", "skipped (--no-restart): run ./scripts/bublex.sh restart to apply the update")
            job.step("verify", "done", "skipped (no restart)")
            job.data["after"] = {"commit": new_commit, **counts()}
            job.set_state("done")
        elif hooks.detached_restart:
            job.step("restart_backend", "running", "handing over to the restart helper", timeout=RESTART_TIMEOUT + 60)
            job.set_state("restarting")
            helper = hooks.restart(frontend)  # the helper restarts both services, then verifies
            if isinstance(helper, int):
                job.data["helper_pid"] = helper
                job.save()
        elif hooks.restart_service is not None:
            _restart_services(job, hooks)
            _finish(job, new_commit, hooks)
        else:
            job.step("restart_backend", "running", timeout=RESTART_TIMEOUT)
            hooks.restart(frontend)
            job.step("restart_backend", "done", "backend restarted")
            job.step("restart_frontend", "done", "restarted together with the backend")
            _finish(job, new_commit, hooks)
    except UpdateFailed as exc:
        _fail(job, str(exc))
    except Exception as exc:  # noqa: BLE001 - never leave the status on "running"
        logger.exception("update failed")
        _fail(job, f"{exc.__class__.__name__}: {exc}")
    return job.data


STEP_LABELS = {
    "preflight": "Checking", "backup": "Backing up", "pull": "Pulling the new version", "setup": "Installing dependencies",
    "restart_backend": "Restarting the backend", "restart_frontend": "Restarting the frontend", "restart": "Restarting",
    "verify": "Checking the new version",
}


def _fail(job: Job, message: str) -> None:
    failed_step = None
    for s in job.data["steps"]:
        if s["state"] == "running":
            s["state"], s["detail"] = "failed", message
            s["finished_at"] = _now()
            failed_step = failed_step or s["name"]
    failed_step = failed_step or next((s["name"] for s in job.data["steps"] if s["state"] == "failed"), None)
    job.data["failed_step"] = failed_step
    prefix = f"{STEP_LABELS.get(failed_step, failed_step)} failed: " if failed_step else ""
    job.data["error"] = f"{prefix}{message} {restore_hint(job.data)}"
    job.set_state("failed")
    if job.emit:
        job.emit({"event": "step", "name": "error", "state": "failed", "detail": job.data["error"]})


def _restart_services(job: Job, hooks: Hooks) -> None:
    """Backend first (migrations run at its start), then the frontend. A failure names the service."""
    for service in ("backend", "frontend"):
        name = f"restart_{service}"
        job.step(name, "running", f"stopping and starting the {service}", timeout=RESTART_TIMEOUT)
        _call(hooks.restart_service, service, job=job)
        job.step(name, "done", f"{service} restarted")


def _finish(job: Job, expected_commit: Optional[str], hooks: Hooks) -> None:
    job.step("verify", "running", "checking the version, the migrations and the counts", timeout=VERIFY_TIMEOUT_SECONDS + 30)
    outcome = _call(hooks.verify, expected_commit, job=job)
    job.data["after"] = {"commit": expected_commit, **counts()}
    if outcome["ok"]:
        job.step("verify", "done", outcome["detail"])
        job.set_state("done")
    else:
        job.step("verify", "failed", " ".join(outcome["problems"]))
        _fail(job, "Verification failed: " + " ".join(outcome["problems"]))


def finish(hooks: Optional[Hooks] = None) -> Dict[str, Any]:
    """Verification only. Called by the helper of OLDER versions after their own ``bublex.sh restart``."""
    hooks = hooks or api_hooks
    job = Job.load(backup_settings()["directory"])
    if job.data["state"] != "restarting":
        return job.data
    for s in job.data["steps"]:
        if s["name"] in ("restart", *RESTART_STEPS) and s["state"] != "done":
            job.step(s["name"], "done", "restarted")
    _finish(job, job.data.get("target_commit") or _short_head(), hooks)
    return job.data


def restart_and_finish(hooks: Optional[Hooks] = None, delay: float = RESTART_DELAY_SECONDS) -> Dict[str, Any]:
    """The detached helper: restart the backend, then the frontend (each with a time limit), then verify.
    Every failure is written to the status file with the step's name, so the app never waits forever."""
    hooks = hooks or api_hooks
    job = Job.load(backup_settings()["directory"])
    if job.data["state"] != "restarting":
        return job.data
    job.data["helper_pid"] = os.getpid()
    job.save()
    if delay:
        time.sleep(delay)  # let the request that started the update finish its answer
    try:
        _restart_services(job, hooks if hooks.restart_service else Hooks(restart_service=_restart_service))
        _finish(job, job.data.get("target_commit") or _short_head(), hooks)
    except UpdateFailed as exc:
        _fail(job, str(exc))
    except Exception as exc:  # noqa: BLE001 - never leave the status on "restarting"
        logger.exception("update restart failed")
        _fail(job, f"{exc.__class__.__name__}: {exc}")
    return job.data


def _spawn_detached(job_id: str, restart: bool) -> None:
    """Run the update in its OWN process (new session). The backend runs with auto-reload in a git checkout:
    ``git pull`` changes backend files, the server reloads and would kill an update that runs inside it."""
    backend_dir = Path(__file__).resolve().parents[2]
    args = [sys.executable, "-m", "app.services.update_apply", "apply", "--yes", "--json", "--job-id", job_id]
    if not restart:
        args.append("--no-restart")
    run_dir = _repo() / ".run"
    log = open(run_dir / "update-job.log", "ab") if run_dir.is_dir() else subprocess.DEVNULL
    subprocess.Popen(args, cwd=backend_dir, start_new_session=True, stdin=subprocess.DEVNULL, stdout=log, stderr=log, close_fds=True)


def start_job(hooks: Optional[Hooks] = None, restart: bool = True) -> str:
    """API entry. Raises ``UpdateBlocked``; returns the job id.

    Normally the update runs in a separate detached process (see ``_spawn_detached``) and the status file is
    its progress. With injected ``hooks`` (the tests) it runs in a background thread instead."""
    plan = build_plan()
    if not plan["can_apply"]:
        raise UpdateBlocked(plan["blockers"])
    if hooks is None:
        job_id = uuid.uuid4().hex[:12]
        _spawn_detached(job_id, restart)
        return job_id
    if not _job_lock.acquire(blocking=False):
        raise UpdateBlocked(["Another update is already running."])
    job = Job(plan["backup"]["directory"])
    job.set_state("running")

    def work() -> None:
        try:
            run_apply(hooks=hooks, restart=restart, plan=plan, job=job)
        finally:
            _job_lock.release()

    threading.Thread(target=work, name="update-apply", daemon=True).start()
    return job.data["job_id"]


def apply_enabled(db) -> bool:
    from app.features import is_enabled

    return is_enabled(db, "update_apply") and is_enabled(db, "update_check")


# ------------------------------------------------------------------ command line

def _cli(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m app.services.update_apply")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("plan").add_argument("--json", action="store_true")
    ap = sub.add_parser("apply")
    ap.add_argument("--yes", action="store_true")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--no-restart", action="store_true")
    ap.add_argument("--job-id", default=None, help="id shown in the status file (the app passes the one it returned)")
    sub.add_parser("finish")
    rf = sub.add_parser("restart-finish")
    rf.add_argument("--delay", type=float, default=RESTART_DELAY_SECONDS)
    args = parser.parse_args(argv)

    if args.cmd == "plan":
        print(json.dumps(build_plan(), indent=None if args.json else 2))
        return 0
    if args.cmd == "finish":
        return 0 if finish().get("state") == "done" else 1
    if args.cmd == "restart-finish":
        return 0 if restart_and_finish(delay=args.delay).get("state") == "done" else 1

    if not args.yes:
        print(json.dumps({"event": "result", "state": "blocked", "error": "Pass --yes to confirm."}))
        return 2
    plan = build_plan()
    if not plan["can_apply"]:
        print(json.dumps({"event": "result", "state": "blocked", "blockers": plan["blockers"], "plan": plan}))
        return 2
    print(json.dumps({"event": "plan", "backup": plan["backup"], "steps": plan["steps"]}), flush=True)
    result = run_apply(emit=lambda e: print(json.dumps(e), flush=True), hooks=cli_hooks, restart=not args.no_restart, plan=plan, job_id=args.job_id)
    print(json.dumps({"event": "result", **result}), flush=True)
    return 0 if result["state"] == "done" else 1


if __name__ == "__main__":
    sys.exit(_cli())
