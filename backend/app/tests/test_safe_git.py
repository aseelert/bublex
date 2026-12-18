"""git must never hang the app: no prompts, hard time limit that kills helpers too, fetch + merge instead of pull."""
import os
import stat
import subprocess
import sys
import tempfile
import time

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_safe_git.db")  # set before the app is imported (as the other tests do)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402

from app.services import safe_git  # noqa: E402


def fake_git(tmp_path, monkeypatch, script):
    """Put a fake `git` first on PATH."""
    path = tmp_path / "git"
    path.write_text("#!/bin/sh\n" + script)
    path.chmod(path.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setenv("PATH", f"{tmp_path}{os.pathsep}{os.environ['PATH']}")


def test_a_hanging_git_is_stopped_with_its_helpers(tmp_path, monkeypatch):
    # git starts a helper (like ssh or a credential helper) that keeps running and holds the output pipes
    # the sleep times carry this process id: suites that run at the same time (the factory runs several) start the
    # same fake git, and a pattern without it found their helpers still running
    marker = f"47.{os.getpid()}"
    fake_git(tmp_path, monkeypatch, f"sleep {marker}1 &\nsleep {marker}2\n")
    started = time.time()
    result = safe_git.run_git("fetch", cwd=tmp_path, timeout=1)
    assert result.timed_out and not result.ok and result.returncode == safe_git.TIMED_OUT_RETURNCODE
    assert time.time() - started < 8, "the caller must not wait for the helper"
    time.sleep(0.3)
    left = subprocess.run(["pgrep", "-f", f"^sleep {marker}[12]$"], capture_output=True, text=True).stdout.strip()
    assert left == "", "the helper process was left running"


def test_git_never_asks_questions_and_stalled_transfers_end(tmp_path, monkeypatch):
    fake_git(tmp_path, monkeypatch, 'echo "$GIT_TERMINAL_PROMPT|$GCM_INTERACTIVE|$GIT_HTTP_LOW_SPEED_LIMIT|$GIT_HTTP_LOW_SPEED_TIME|$GIT_SSH_COMMAND"\n')
    out = safe_git.run_git("fetch", cwd=tmp_path, timeout=5).stdout.strip()
    prompt, gcm, limit, seconds, ssh = out.split("|", 4)
    assert (prompt, gcm) == ("0", "never") and int(limit) > 0 and int(seconds) <= 30
    assert "BatchMode=yes" in ssh and "ConnectTimeout=" in ssh and "ServerAliveInterval=" in ssh


def test_a_failing_or_missing_git_is_a_result_not_an_exception(tmp_path, monkeypatch):
    fake_git(tmp_path, monkeypatch, "echo no good >&2\nexit 3\n")
    bad = safe_git.run_git("fetch", cwd=tmp_path, timeout=5)
    assert (bad.returncode, bad.timed_out, bad.ok) == (3, False, False) and "no good" in bad.text()
    monkeypatch.setenv("PATH", str(tmp_path / "empty"))
    missing = safe_git.run_git("status", cwd=tmp_path, timeout=5)
    assert missing.returncode == 127 and not missing.ok


def test_the_updater_never_calls_git_pull():
    """`git pull` does network and file changes in one step; the updater uses fetch + merge --ff-only."""
    source = open(os.path.join(os.path.dirname(__file__), "..", "services", "update_apply.py"), encoding="utf-8").read()
    assert '_run_git("pull"' not in source and '_git_out("pull"' not in source
    assert '"fetch"' in source and '"merge", "--ff-only"' in source
