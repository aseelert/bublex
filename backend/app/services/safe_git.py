"""Run git so that it can never hang the app.

Used by the update check, the update (app and terminal) and the version info. What it guarantees:

* **No questions.** ``GIT_TERMINAL_PROMPT=0``, no credential manager prompt, ssh in batch mode: a remote that
  needs a login makes git fail at once instead of waiting for a password nobody can type.
* **Stalled transfers end.** ssh gives up connecting after 10 s and a dead connection after about 15 s;
  https transfers slower than 1 kB/s for 20 s are aborted.
* **A hard time limit that really stops it.** On a timeout the whole process group is killed (git starts
  helpers such as ssh or a credential helper that would otherwise keep the output pipes open and make the
  caller wait for them), and the result says ``timed_out``.
* **Never raises for a failing git.** The result carries the return code and the output.

``git pull`` is deliberately not used by the updater: it is split into ``git fetch`` (network, safe to stop,
touches only ``.git``) and a local ``git merge --ff-only`` (fast, no network).
"""
import os
import signal
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping, Optional, Union

GIT_ENV = {
    "GIT_TERMINAL_PROMPT": "0",
    "GCM_INTERACTIVE": "never",
    "GIT_SSH_COMMAND": "ssh -o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=5 -o ServerAliveCountMax=3",
    "GIT_HTTP_LOW_SPEED_LIMIT": "1000",
    "GIT_HTTP_LOW_SPEED_TIME": "20",
    "GIT_OPTIONAL_LOCKS": "0",  # read-only commands never take the index lock
}
TIMED_OUT_RETURNCODE = 124


@dataclass
class GitResult:
    returncode: int
    stdout: str = ""
    stderr: str = ""
    timed_out: bool = False

    @property
    def ok(self) -> bool:
        return self.returncode == 0 and not self.timed_out

    def text(self) -> str:
        return (self.stdout if self.ok else (self.stderr or self.stdout)).strip()


def run_git(*args: str, cwd: Union[str, Path], timeout: float = 20, env: Optional[Mapping[str, str]] = None) -> GitResult:
    """Run ``git <args>`` in ``cwd`` with a hard limit of ``timeout`` seconds (see the module docstring)."""
    try:
        proc = subprocess.Popen(
            ["git", "-c", "core.fsmonitor=false", *args], cwd=str(cwd), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            stdin=subprocess.DEVNULL, text=True, env={**os.environ, **GIT_ENV, **(env or {})}, start_new_session=True,
        )
    except OSError as exc:  # git is not installed, or the folder is gone
        return GitResult(127, "", str(exc))
    try:
        out, err = proc.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        try:
            os.killpg(proc.pid, signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            proc.kill()
        try:
            out, err = proc.communicate(timeout=5)
        except subprocess.TimeoutExpired:  # a helper in another session still holds the pipes: give up on its output
            out = err = ""
        return GitResult(TIMED_OUT_RETURNCODE, out or "", err or "", timed_out=True)
    return GitResult(proc.returncode, out, err)
