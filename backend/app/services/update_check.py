"""Update check: is the running Bublex behind ``origin/main``? (#122)

Opt-in (feature flag ``update_check``, default off). It only **tells**; it never pulls, merges,
restarts or edits a file in the working tree.

How it works, with plain git against the ``origin`` remote of the checkout the backend runs from
(no hard-coded URL, so a private GitHub host works):

1. ``git fetch origin main`` (updates only ``.git``: the remote-tracking branch ``origin/main``)
2. compare the **running** commit (the one the process started with, see ``version.py``) with
   ``origin/main``: ``git rev-list --count <running>..origin/main`` and the subjects of those commits
3. the new ``docs/changelog.md`` titles (bold titles that exist on ``origin/main`` but not in the
   running copy) give a release-style summary

**Homebrew installs** have no git checkout (the code is in Homebrew's Cellar). For them the check lists the
release tags of the public repository (``git ls-remote --tags``, nothing is downloaded and nothing about
your data is sent) and compares the newest ``vX.Y.Z`` with the running ``BACKEND_VERSION``. The update
itself stays ``bublex upgrade`` in a terminal.

Statuses: ``disabled`` (flag off), ``unchecked`` (not checked yet), ``up_to_date``, ``behind``
(N commits on origin/main that are not running), ``restart_needed`` (the checkout was pulled but the
backend still runs the old commit), ``not_on_main`` (a feature branch is running, "behind main" would
mean something else) and ``cannot_check`` (offline, no remote, git missing; never an error).

The result is cached in memory. ``refresh_in_background`` starts a check when the cache is older than a
day; the notification feed only reads the cache, so it never waits for the network.
"""
import logging
import os
import re
import shlex
import signal
import socket
import subprocess
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from app import version
from app.services import safe_git
from app.features import is_enabled
from app import branding

logger = logging.getLogger(__name__)

REMOTE = "origin"
BRANCH = "main"
CHECK_EVERY = timedelta(hours=24)
RETRY_AFTER_FAILURE = timedelta(minutes=30)  # offline / VPN off: look again soon, but not on every request
REACHABLE_TIMEOUT = 3.0
FETCH_TIMEOUT = 25
MAX_COMMITS = 30
MAX_TITLES = 12
# Where Homebrew installs look for new releases (the tap and the formula live in this repository).
DEFAULT_RELEASES_URL = "https://github.com/aseelert/bublex.git"
_TAG_RE = re.compile(r"refs/tags/v(\d+)\.(\d+)\.(\d+)$")


def releases_url() -> str:
    """``BUBLEX_UPDATE_RELEASES_URL`` overrides the public repository (a fork, or a test repository)."""
    return branding.env("UPDATE_RELEASES_URL", "").strip() or DEFAULT_RELEASES_URL


def _version_tuple(text: str) -> Optional[Tuple[int, int, int]]:
    m = re.match(r"^v?(\d+)\.(\d+)\.(\d+)", (text or "").strip())
    return (int(m.group(1)), int(m.group(2)), int(m.group(3))) if m else None


def newer_releases(ls_remote_output: str, running_version: str) -> List[str]:
    """Release versions (``X.Y.Z``, newest first) in ``git ls-remote --tags`` output that are newer than the running one."""
    running = _version_tuple(running_version) or (0, 0, 0)
    found = set()
    for line in (ls_remote_output or "").splitlines():
        m = _TAG_RE.search(line.strip())
        if m:
            found.add((int(m.group(1)), int(m.group(2)), int(m.group(3))))
    return [".".join(map(str, v)) for v in sorted((v for v in found if v > running), reverse=True)]


def update_commands() -> List[str]:
    """The exact commands to paste into a terminal, with the real Bublex folder (restart = backend AND frontend)."""
    if _install_method() == "homebrew":  # the code folder is Homebrew's Cellar: never `git pull` there
        return ["bublex upgrade", "bublex restart"]
    if _install_method() == "docker":  # the code is the image: run this where the compose file is, not in the container
        return [_docker_command()]
    return [f"cd {shlex.quote(str(version._REPO_ROOT))}", "git pull", "./scripts/bublex.sh setup", "./scripts/bublex.sh restart"]


def update_steps() -> List[str]:
    """The same as readable steps; the folder is the one this backend runs from."""
    if _install_method() == "homebrew":
        return [
            "Open a terminal and stop Bublex: bublex stop   (the backup needs the vector index to be idle)",
            "bublex upgrade   (backs up SQLite and Milvus, then runs brew upgrade bublex)",
            "bublex start   (migrations run at start)",
            "Reload the page",
        ]
    if _install_method() == "docker":
        return [
            "Make a backup first: Settings, Backup, Run backup now",
            "On the machine that runs the container, go to the folder with the compose file",
            f"{_docker_command()}   (your data stays in the mounted folders; migrations run at start)",
            "Reload the page",
        ]
    root = shlex.quote(str(version._REPO_ROOT))
    return [
        f"Open a terminal and go to the Bublex folder: cd {root}",
        "git pull   (on the main branch)",
        "./scripts/bublex.sh setup   (needed only if requirements.txt or package-lock.json changed; running it anyway is harmless)",
        "./scripts/bublex.sh restart   (restarts the backend and the frontend; migrations run at start)",
        "Reload the page",
    ]
_TITLE_RE = re.compile(r"^- \*\*(.+?)\*\*", re.MULTILINE)

_lock = threading.Lock()
_cache: Dict[str, Any] = {}
_running = False


# Never wait for a password or a host-key question: see safe_git (a check that cannot log in just says "cannot check").
_GIT_ENV = safe_git.GIT_ENV


def network_allowed() -> bool:
    """``BUBLEX_UPDATE_CHECK_NETWORK=off`` keeps the check from fetching (used by the automated tests)."""
    return branding.env("UPDATE_CHECK_NETWORK", "").strip().lower() not in ("off", "0", "false", "no")


def _git(*args: str, timeout: int = 10) -> Optional[str]:
    """Output of a git command in the repository root, or None when it fails or runs into its time limit."""
    done = safe_git.run_git(*args, cwd=version._REPO_ROOT, timeout=timeout)
    return done.stdout.strip() if done.ok else None


def remote_host_port(url: Optional[str]) -> Optional[Tuple[str, int]]:
    """Host and port a remote URL needs (https -> 443, ssh/scp-style -> 22); None for a local path."""
    if not url:
        return None
    url = url.strip()
    scp = re.match(r"^(?:[\w.\-]+@)?([\w.\-]+):(?!//)", url)  # git@host:org/repo.git
    if scp and "://" not in url:
        return scp.group(1), 22
    parsed = urlparse(url)
    if parsed.scheme in ("http", "https", "ssh", "git") and parsed.hostname:
        default = {"http": 80, "https": 443, "ssh": 22, "git": 9418}[parsed.scheme]
        return parsed.hostname, parsed.port or default
    return None


def reachable(host: str, port: int, timeout: float = REACHABLE_TIMEOUT) -> bool:
    """Can a TCP connection to the git server be opened within a few seconds? (Offline, VPN off, host down -> False.)"""
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _docker_command() -> str:
    from app.services import install_method

    return install_method.docker_command()


def _install_method() -> str:
    """git | homebrew | docker | unknown, so the UI shows Update now only for a git checkout."""
    try:
        from app.services import install_method

        return install_method.detect()["method"]
    except Exception:  # noqa: BLE001 - never let the version label break the status
        return "unknown"


def _base(status: str) -> Dict[str, Any]:
    info = version.git_info()
    return {
        "status": status,
        "running_commit": info["commit"],
        "running_branch": info["branch"],
        "remote_commit": None,
        "behind_count": 0,
        "commits": [],
        "changelog_titles": [],
        "restart_needed": False,
        "install_method": _install_method(),
        "steps": update_steps(),
        "commands": update_commands(),
        "checked_at": None,
        "message": None,
        "reachable": None,  # False when the git server could not be reached (offline / VPN off)
        "running_version": version.BACKEND_VERSION,
        "latest_version": None,  # Homebrew installs: the newest release tag (X.Y.Z) when it is newer
    }


def _titles(text: Optional[str]) -> List[str]:
    """Bold entry titles of a changelog text, newest first. The whole file, not only ``[Unreleased]``: after a
    release the new entries move into a ``[X.Y.Z]`` section, and the running copy does not have them either."""
    if not text:
        return []
    return [t.strip().rstrip(".") for t in _TITLE_RE.findall(text)]


def compute_status() -> Dict[str, Any]:
    """Fetch and compare (blocking, a few seconds). Does not touch the cache."""
    result = _base("cannot_check")
    result["checked_at"] = _utc_now().strftime("%Y-%m-%dT%H:%M:%SZ")
    if not network_allowed():
        result["message"] = "The check is disabled by BUBLEX_UPDATE_CHECK_NETWORK."
        return result
    if result["install_method"] in ("homebrew", "docker"):  # no git checkout: compare release tags instead
        return _release_status(result)
    running = result["running_commit"]
    if not running:
        result["message"] = "The running commit is unknown (no git information)."
        return result
    remote_url = _git("remote", "get-url", REMOTE)
    if remote_url is None:
        result["message"] = f"This copy has no '{REMOTE}' remote to compare with."
        return result
    target = remote_host_port(remote_url)
    if target and not reachable(*target):
        # the update check only makes sense when the git server can be reached: say so quietly, do not try git
        result["message"] = f"The git server {target[0]} is not reachable (offline, or the VPN is off). The update check needs it; nothing is wrong with Bublex."
        result["reachable"] = False
        return result
    if _git("fetch", "--quiet", REMOTE, BRANCH, timeout=FETCH_TIMEOUT) is None:
        result["message"] = f"Could not reach '{REMOTE}'. Offline, or the remote needs a login."
        return result
    remote_full = _git("rev-parse", f"refs/remotes/{REMOTE}/{BRANCH}")
    if not remote_full:
        result["message"] = f"'{REMOTE}/{BRANCH}' was not found after the fetch."
        return result
    result["remote_commit"] = remote_full[:7]

    if result["running_branch"] != BRANCH:
        result["status"] = "not_on_main"
        result["message"] = f"Running branch '{result['running_branch']}', not '{BRANCH}'. The update check compares with '{BRANCH}'."
        return result

    count = _git("rev-list", "--count", f"{running}..{REMOTE}/{BRANCH}")
    if count is None:
        result["message"] = "The running commit is not known to the repository (try a fetch of all branches)."
        return result
    result["behind_count"] = int(count or 0)
    disk = _git("rev-parse", "--short", "HEAD")
    disk_behind = _git("rev-list", "--count", f"HEAD..{REMOTE}/{BRANCH}")
    if result["behind_count"] > 0 and disk and disk != running and disk_behind == "0":
        # the checkout already contains everything on origin/main; only the running process is old
        result["status"] = "restart_needed"
        result["restart_needed"] = True
        result["message"] = f"The folder is at {disk} but the backend still runs {running}. Restart the backend to apply it."
    elif result["behind_count"] > 0:
        result["status"] = "behind"
        log = _git("log", f"--max-count={MAX_COMMITS}", "--format=%h\x1f%s", f"{running}..{REMOTE}/{BRANCH}") or ""
        result["commits"] = [dict(zip(("sha", "subject"), line.split("\x1f", 1))) for line in log.splitlines() if "\x1f" in line]
        new_titles = _titles(_git("show", f"{REMOTE}/{BRANCH}:docs/changelog.md"))
        old_titles = set(_titles(_git("show", f"{running}:docs/changelog.md")))
        result["changelog_titles"] = [t for t in new_titles if t not in old_titles][:MAX_TITLES]
    else:
        result["status"] = "up_to_date"
    return result


def _release_status(result: Dict[str, Any]) -> Dict[str, Any]:
    """Homebrew or container install: compare the running version with the release tags of the public repository."""
    url = releases_url()
    target = remote_host_port(url)
    if target and not reachable(*target):
        result["message"] = f"{target[0]} is not reachable (offline?). The update check needs it; nothing is wrong with Bublex."
        result["reachable"] = False
        return result
    done = safe_git.run_git("ls-remote", "--tags", "--refs", url, cwd=Path.home(), timeout=FETCH_TIMEOUT)
    if not done.ok:
        result["message"] = "Could not read the releases. Offline, or the repository is not reachable."
        return result
    newer = newer_releases(done.stdout, result["running_version"])
    result["behind_count"] = len(newer)
    if newer:
        result["status"] = "behind"
        result["latest_version"] = newer[0]
        result["remote_commit"] = f"v{newer[0]}"
        result["commits"] = [{"sha": f"v{v}", "subject": f"Bublex {v}"} for v in newer[:MAX_COMMITS]]
        how = _docker_command() if result["install_method"] == "docker" else "bublex upgrade"
        result["message"] = f"Bublex {newer[0]} is available (you run {result['running_version']}). Update with: {how}"
    else:
        result["status"] = "up_to_date"
    return result


def check_now() -> Dict[str, Any]:
    """Run a check and store it as the cached result."""
    global _running
    with _lock:
        busy = _running
        _running = True
    if busy:
        # another check is running: answer with the last result. Done OUTSIDE the lock (a plain Lock is not
        # re-entrant; calling get_cached() inside it deadlocked every later status and notification call).
        return get_cached()
    try:
        result = compute_status()
    finally:
        with _lock:
            _running = False
    with _lock:
        _cache.clear()
        _cache.update(result)
    return dict(result)


def get_cached() -> Dict[str, Any]:
    with _lock:
        cached = dict(_cache) if _cache else None
    # _base() runs git (install method): never while holding the lock
    return cached if cached is not None else _base("unchecked")


def is_stale(now: Optional[datetime] = None) -> bool:
    cached = get_cached()
    if not cached.get("checked_at"):
        return True
    checked = datetime.strptime(cached["checked_at"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
    wait = RETRY_AFTER_FAILURE if cached.get("status") == "cannot_check" else CHECK_EVERY
    return (now or _utc_now()) - checked >= wait


def refresh_in_background() -> bool:
    """Start a check in a thread when the cache is older than a day. Returns whether one was started."""
    if _running or not is_stale():
        return False
    threading.Thread(target=check_now, name="update-check", daemon=True).start()
    return True


def status_for(db: Session, refresh: bool = False) -> Dict[str, Any]:
    """The status shown by the API and the MCP tool; ``disabled`` while the flag is off (nothing leaves the computer)."""
    if not is_enabled(db, "update_check"):
        return _base("disabled")
    return check_now() if refresh else get_cached()


def reset_for_tests() -> None:
    with _lock:
        _cache.clear()
